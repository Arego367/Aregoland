// Aufgabe 843 — Smoke-Test für den Nest-Byte-RÜCKHOLWEG (Loch 1).
//
// Beweist den neuen Raushol-Pfad am echten Byte-Server (daemon/nest/byte-server.js):
//  1. Ein Client (Web-Crypto-Material aus dem Konto-Geheimnis) lädt ein Objekt
//     mit Name/MIME hoch (PUT /nest/object).
//  2. GET /nest/objects → verschlüsselte Liste, enthält Hash + Name + MIME.
//  3. GET /nest/object/<hash> → verschlüsselte Bytes, entschlüsselt == Original.
//  4. Auth-Schutz: ohne/mit falschem Bearer → 401.
//  5. Unbekannter Fingerabdruck → 404.
//  6. Bereichs-Filter der Liste (?area=).
//
// Lauf: node tests/nest-byte-retrieval.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webcrypto, createHash } from 'crypto';

/** Einen freien TCP-Port vom OS holen (Port 0 gilt im Byte-Server als „aus"). */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

import { openNestStore } from '../daemon/nest/account-store.js';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';

const subtle = webcrypto.subtle;
const SECRET = 'test-account-secret-843-rueckholweg';
const HKDF_INFO = 'v1';

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Client-Material (Web Crypto) — key/auth aus dem Konto-Geheimnis, wie die App.
async function clientMaterial(accountSecret) {
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(accountSecret), 'HKDF', false, ['deriveBits']);
  const keyBits = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('aregoland-nest-byte-key'), info: enc.encode(HKDF_INFO) },
    baseKey, 256,
  );
  const authBits = await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('aregoland-nest-byte-auth'), info: enc.encode(HKDF_INFO) },
    baseKey, 256,
  );
  const key = await subtle.importKey('raw', keyBits, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  return { key, authToken: b64url(new Uint8Array(authBits)) };
}

/** iv(12)‖ct+tag verschlüsseln (wie der Web-Crypto-Client schreibt). */
async function encryptBody(key, plainBuf) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBuf);
  return Buffer.concat([Buffer.from(iv), Buffer.from(new Uint8Array(cipher))]);
}

/** iv(12)‖ct+tag entschlüsseln (wie der Client eine Nest-Antwort liest). */
async function decryptBody(key, encBuf) {
  const iv = encBuf.subarray(0, 12);
  const ct = encBuf.subarray(12);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return Buffer.from(new Uint8Array(plain));
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'nest-retr-'));
  const store = openNestStore(dir);
  const backend = createFsStorage(dir);
  const nestStorage = createNestStorage({ backend, store });
  const port = await freePort();
  const cfg = { bytePort: port, byteHost: '127.0.0.1', byteMaxBytes: 8 * 1024 * 1024 };

  const handle = startByteServer({
    cfg, nestStorage, accountSecret: SECRET,
    store, account: { deviceId: 'nest-dev-1', deviceName: 'Nest' }, log: () => {},
  });
  assert.ok(handle.server, 'Byte-Server startet');
  await once(handle.server, 'listening');
  const base = `http://127.0.0.1:${port}`;

  const client = await clientMaterial(SECRET);
  const authH = { Authorization: `Bearer ${client.authToken}` };

  // ── 1) Upload eines Foto-Objekts mit Name/MIME ──────────────────────────────
  const photo = Buffer.from('FOTO-BYTES äöü ✓ '.repeat(500), 'utf8');
  const photoHash = createHash('sha256').update(photo).digest('hex');
  {
    const body = await encryptBody(client.key, photo);
    const res = await fetch(`${base}/nest/object`, {
      method: 'PUT',
      headers: {
        ...authH, 'Content-Type': 'application/octet-stream',
        'X-Nest-Area': 'photos', 'X-Nest-Hash': photoHash,
        'X-Nest-Name': encodeURIComponent('Urlaub 2026.jpg'), 'X-Nest-Mime': 'image/jpeg',
      },
      body,
    });
    assert.strictEqual(res.status, 200, '1 Upload 200');
    const j = await res.json();
    assert.strictEqual(j.hash, photoHash, '1 Server bestätigt den Fingerabdruck');
  }

  // Ein zweites Objekt (Dokument) für den Bereichs-Filter.
  const doc = Buffer.from('DOKUMENT-INHALT '.repeat(100), 'utf8');
  const docHash = createHash('sha256').update(doc).digest('hex');
  {
    const body = await encryptBody(client.key, doc);
    const res = await fetch(`${base}/nest/object`, {
      method: 'PUT',
      headers: {
        ...authH, 'Content-Type': 'application/octet-stream',
        'X-Nest-Area': 'documents', 'X-Nest-Hash': docHash,
        'X-Nest-Name': encodeURIComponent('Vertrag.pdf'), 'X-Nest-Mime': 'application/pdf',
      },
      body,
    });
    assert.strictEqual(res.status, 200, '1b Dokument-Upload 200');
  }

  // ── 2) GET /nest/objects → verschlüsselte Liste mit Name/MIME ───────────────
  {
    const res = await fetch(`${base}/nest/objects`, { headers: authH });
    assert.strictEqual(res.status, 200, '2 Liste 200');
    const enc = Buffer.from(new Uint8Array(await res.arrayBuffer()));
    const payload = JSON.parse((await decryptBody(client.key, enc)).toString('utf8'));
    assert.strictEqual(payload.ok, true, '2 ok');
    assert.strictEqual(payload.objects.length, 2, '2 beide Objekte gelistet');
    const p = payload.objects.find((o) => o.hash === photoHash);
    assert.ok(p, '2 Foto in der Liste');
    assert.strictEqual(p.name, 'Urlaub 2026.jpg', '2 Anzeige-Name reist mit (E2E)');
    assert.strictEqual(p.mime, 'image/jpeg', '2 MIME reist mit');
    assert.strictEqual(p.area, 'photos', '2 Bereich korrekt');
    assert.strictEqual(p.sizeBytes, photo.length, '2 Größe korrekt');
  }

  // ── 3) GET /nest/object/<hash> → Bytes zurück, entschlüsselt == Original ────
  {
    const res = await fetch(`${base}/nest/object/${photoHash}`, { headers: authH });
    assert.strictEqual(res.status, 200, '3 Objekt 200');
    const enc = Buffer.from(new Uint8Array(await res.arrayBuffer()));
    const bytes = await decryptBody(client.key, enc);
    assert.ok(bytes.equals(photo), '3 zurückgeholte Bytes == Original');
    assert.strictEqual(createHash('sha256').update(bytes).digest('hex'), photoHash, '3 Fingerabdruck stimmt');
  }

  // ── 4) Auth-Schutz ──────────────────────────────────────────────────────────
  {
    const noAuth = await fetch(`${base}/nest/object/${photoHash}`);
    assert.strictEqual(noAuth.status, 401, '4 ohne Bearer → 401');
    const badAuth = await fetch(`${base}/nest/object/${photoHash}`, { headers: { Authorization: 'Bearer falsch' } });
    assert.strictEqual(badAuth.status, 401, '4 falscher Bearer → 401');
    const listNoAuth = await fetch(`${base}/nest/objects`);
    assert.strictEqual(listNoAuth.status, 401, '4 Liste ohne Bearer → 401');
  }

  // ── 5) Unbekannter Fingerabdruck → 404 ──────────────────────────────────────
  {
    const missing = 'f'.repeat(64);
    const res = await fetch(`${base}/nest/object/${missing}`, { headers: authH });
    assert.strictEqual(res.status, 404, '5 unbekannter Hash → 404');
  }

  // ── 6) Bereichs-Filter ──────────────────────────────────────────────────────
  {
    const res = await fetch(`${base}/nest/objects?area=documents`, { headers: authH });
    const enc = Buffer.from(new Uint8Array(await res.arrayBuffer()));
    const payload = JSON.parse((await decryptBody(client.key, enc)).toString('utf8'));
    assert.strictEqual(payload.objects.length, 1, '6 Filter area=documents → nur 1');
    assert.strictEqual(payload.objects[0].hash, docHash, '6 richtiges Objekt gefiltert');
  }

  // ── 7) Gesetzter, aber ungültiger Bereich → leere Liste (nicht „alles") ──────
  {
    const res = await fetch(`${base}/nest/objects?area=quatsch`, { headers: authH });
    assert.strictEqual(res.status, 200, '7 ungültiger Bereich → 200');
    const enc = Buffer.from(new Uint8Array(await res.arrayBuffer()));
    const payload = JSON.parse((await decryptBody(client.key, enc)).toString('utf8'));
    assert.strictEqual(payload.objects.length, 0, '7 ungültiger Bereich → leere Liste');
  }

  handle.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
  console.log('\nAlle Nest-Byte-Rückholweg-Tests OK');
}

main().catch((err) => { console.error('Test-Fehler:', err); process.exit(1); });
