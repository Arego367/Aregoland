// Sicherheits-/Funktions-Regression Aufgabe 325 (Folge aus Audit 135 B5) —
// MLS-KeyPackages für Konten OHNE Verzeichnis-Eintrag (Kinder stehen nie im
// user_directory).
//
// Vorher: POST /mls/keypackages und DELETE /mls/keypackages/:id/:deviceId prüften
// die Signatur nur gegen den Verzeichnis-Schlüssel (verifyEcdsaSignature). Ein Kind
// hat keinen → 403, konnte also kein KeyPackage hochladen → keine Teilnahme an
// MLS-Gruppen-Chats. Jetzt: selbst-zertifizierender Pfad (verifyIdentityOwnership
// + Anker, Aufgabe 283), genau wie bei den /prekeys-Endpoints (B5).
//
// Geprüft:
//   1. Kind lädt KeyPackages mit public_key_jwk hoch            → 200, Pool wächst.
//   2. Upload OHNE public_key_jwk und ohne Verzeichnis-Eintrag  → 403.
//   3. Fremder Public-Key (hasht nicht zur ID)                  → 403.
//   4. Anker-Schutz: fremdes Schlüsselpaar gegen verankerte ID  → 403.
//   5. GET-Fetch (bewusst signaturfrei, wie GET /prekeys/:id) konsumiert ein KP.
//   6. Self-cert-DELETE löscht die eigenen KeyPackages          → 200, dann leer.
//
// Lauf: node signaling-server/mls-keypackage-child-selfcert.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-mls-keypackage-child-selfcert-smoke.db';
const TEST_PORT = '33892';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function req(method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

const DEVICE_ID = 1234;

// Baut einen gültigen POST /mls/keypackages-Body. identity_key (libsignal) und die
// KeyPackages sind Platzhalter-Base64 — die Signatur prüft der Server über die
// ECDSA-Identität, der KeyPackage-Inhalt ist für diesen Endpoint opak.
async function makeUploadBody(identity, { withPubkey = true, count = 3, deviceId = DEVICE_ID } = {}) {
  const timestamp = new Date().toISOString();
  const identity_key = Buffer.from('dummy-curve25519-pub').toString('base64');
  const signature = await sign(identity.priv, identity.id + ':mls:' + deviceId + ':' + timestamp);
  return {
    device_id: identity.id,
    registration_id: deviceId,
    identity_key,
    key_packages: Array.from({ length: count }, (_, i) => Buffer.from('kp' + i).toString('base64')),
    ...(withPubkey ? { public_key_jwk: identity.jwk } : {}),
    signature,
    timestamp,
  };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const kid = await makeChildIdentity();   // Kind, NICHT im Verzeichnis

  // 1) Self-cert-Upload → 200 (vorher 403, weil kein Verzeichnis-Schlüssel).
  const r1 = await req('POST', '/mls/keypackages', await makeUploadBody(kid, { count: 3 }));
  assertEq(r1.status, 200, '1 Kind-Upload mit public_key_jwk');
  assertEq(r1.json?.remaining, 3, '1 KeyPackage-Anzahl gespeichert');

  // 2) Upload OHNE public_key_jwk und ohne Verzeichnis-Eintrag → 403.
  const kid2 = await makeChildIdentity();
  const r2 = await req('POST', '/mls/keypackages', await makeUploadBody(kid2, { withPubkey: false }));
  assertEq(r2.status, 403, '2 Upload ohne Self-cert + ohne Verzeichnis abgewiesen');
  assertEq(r2.json?.error, 'invalid_signature', '2 Fehlertext');

  // 3) Fremder Public-Key (gehört nicht zur beanspruchten ID) → 403.
  const attacker = await makeChildIdentity();
  const ts3 = new Date().toISOString();
  const forged = {
    device_id: kid2.id,            // fremde ID beansprucht
    registration_id: DEVICE_ID,
    identity_key: Buffer.from('x').toString('base64'),
    key_packages: [Buffer.from('kp').toString('base64')],
    public_key_jwk: attacker.jwk,      // hasht NICHT zu kid2.id
    signature: await sign(attacker.priv, kid2.id + ':mls:' + DEVICE_ID + ':' + ts3),
    timestamp: ts3,
  };
  const r3 = await req('POST', '/mls/keypackages', forged);
  assertEq(r3.status, 403, '3 fremder Public-Key abgewiesen');

  // 4) Anker-Schutz: derselbe Angreifer kann auch gegen die bereits verankerte
  //    Kind-ID nicht schreiben — die ID-Ableitung passt nicht.
  const ts4 = new Date().toISOString();
  const r4 = await req('POST', '/mls/keypackages', {
    device_id: kid.id,             // verankerte Kind-ID
    registration_id: DEVICE_ID,
    identity_key: Buffer.from('y').toString('base64'),
    key_packages: [Buffer.from('kp').toString('base64')],
    public_key_jwk: attacker.jwk,
    signature: await sign(attacker.priv, kid.id + ':mls:' + DEVICE_ID + ':' + ts4),
    timestamp: ts4,
  });
  assertEq(r4.status, 403, '4 fremder Schlüssel gegen verankerte ID abgewiesen');

  // 5) GET-Fetch (bewusst ohne Anfrage-Signatur, wie GET /prekeys/:id): ein Founder
  //    zieht ein KeyPackage des Kindes. Konsumiert genau eines pro Gerät.
  const r5 = await req('GET', `/mls/keypackages/${encodeURIComponent(kid.id)}`);
  assertEq(r5.status, 200, '5 Fetch eines Kind-KeyPackages');
  // 340b: eine Zeile je Geräte-ID → Single-Device-Antwort { device_id, key_package }.
  assertEq(r5.json?.device_id, kid.id, '5 Antwort trägt die Geräte-ID');
  assertEq(typeof r5.json?.key_package === 'string', true, '5 genau ein KeyPackage geliefert');
  const statusAfterFetch = await req('GET', `/mls/keypackages/${encodeURIComponent(kid.id)}/status`);
  assertEq(statusAfterFetch.json?.remaining, 2, '5 Pool nach Konsum 3-1=2');

  // 6) Self-cert-DELETE löscht die eigenen KeyPackages → danach Pool leer.
  const tsD = new Date().toISOString();
  const del = {
    public_key_jwk: kid.jwk,
    signature: await sign(kid.priv, kid.id + ':mls-delete:' + DEVICE_ID + ':' + tsD),
    timestamp: tsD,
  };
  const r6 = await req('DELETE', `/mls/keypackages/${encodeURIComponent(kid.id)}/${DEVICE_ID}`, del);
  assertEq(r6.status, 200, '6 Self-cert-DELETE');
  const statusAfterDelete = await req('GET', `/mls/keypackages/${encodeURIComponent(kid.id)}/status`);
  assertEq(statusAfterDelete.json?.remaining, 0, '6 Pool nach DELETE weg');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
