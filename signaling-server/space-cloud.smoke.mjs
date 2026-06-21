// Smoke-Test für den Ordner-Schlüssel-Speicher der Haus-Wolke (418e/418i).
//
// Seit dem 524-A6b-Server-Abbau läuft die Haus-Wolke (Ordner/Dateien/Versionen/
// Papierkorb/Delegation) client-direkt — die früheren Server-Endpunkte
// /space-cloud-folder und /space-cloud-file gibt es nicht mehr (ihre Smoke-Blöcke
// wurden mit Aufgabe 545 entfernt). Der EINZIGE noch server-seitige Haus-Wolke-
// Pfad ist die blinde persistente Ablage der gewrappten Ordner-Schlüssel:
// `POST/GET /space-cloud-folder-key`. Der Server speichert nur undurchsichtige
// ECIES-Blobs, prüft NUR die Signatur (POST: `set_by`; GET: `recipient` == Caller)
// + EUDI-Bann — keine „wer darf"-Liste, kein Mitglieder-Roster.
//
// Geprüft wird:
//   1) Gründer legt zwei Blobs ab (Inhalts-Ordner + Namens-Sentinel) → das
//      Mitglied zieht beide in EINEM Catch-up-Abruf (GET ohne folder_id, 418i),
//      jeder Eintrag mit folder_id-Label, Namens-Sentinel enthalten.
//   2) GET MIT folder_id liefert nur die Blobs dieses einen Ordners.
//   3) Negativ: Caller != recipient → 403; falsche Signatur → 401;
//      set_by != Caller → 401.
//
// Lauf: `node signaling-server/space-cloud.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-cloud-smoke.db';
const TEST_PORT = '33743';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code) => {
  if (code !== null && code !== 0) {
    process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
});

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`assertion failed: ${label}`);
}
function assertJsonContentType(res, label) {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`assertion failed: ${label} — expected application/json, got "${ct}"`);
  }
}

// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys (volle 96-Bit-ID, 12 Byte, 2-Byte-Gruppen), damit der selbst-
// zertifizierende WS-Auth-Pfad greift und der Schlüssel im user_directory landet.
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

// 374: Der Server prüft jede signierte HTTP-Anfrage gegen den LIVE im WS-Login
// bewiesenen, an die offene Verbindung gebundenen Schlüssel — die Identität muss
// per online() online sein und die WS-Verbindung bis zum Test-Ende offen halten.
const sockets = [];
async function registerUserPubkey(id) {
  sockets.push(await online(TEST_PORT, { id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey }));
}

async function run() {
  await waitForReady();

  const SPACE_ID = 'space-cloud-folder-key-smoke-1';
  const FOLDER_ID = 'scfolder-content-1';
  const NAME_SENTINEL = '__space-names__';
  const founderIdent = await generateIdentity();
  const memberIdent = await generateIdentity();
  const FOUNDER = founderIdent.deviceId;
  const MEMBER = memberIdent.deviceId;
  await registerUserPubkey(founderIdent);
  await registerUserPubkey(memberIdent);

  // ── 1) Zwei Blobs ablegen, Catch-up zieht beide (418i) ──────────────────
  for (const [fid, kid] of [[FOLDER_ID, 'k-content-1'], [NAME_SENTINEL, 'k-names-1']]) {
    const sts = Date.now();
    const scanon = `space-cloud-folder-key-set|${SPACE_ID}|${fid}|${kid}|${FOUNDER}|${sts}`;
    const ssig = await signCanonical(founderIdent.privateKey, scanon);
    const res = await fetch(`${BASE}/space-cloud-folder-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        space_id: SPACE_ID, folder_id: fid, key_id: kid, set_by: FOUNDER,
        entries: [{ recipient_device_id: MEMBER, wrapped_blob: `opaque-${kid}` }],
        signature: ssig, timestamp: sts,
      }),
    });
    assertJsonContentType(res, `folder-key store ${kid}`);
    assertEq(res.status, 200, `folder-key store ${kid} status`);
    assertEq((await res.json()).stored, 1, `folder-key store ${kid} stored count`);
  }
  console.log('  ✓ Gründer legt zwei Schlüssel-Blobs ab (Inhalts-Ordner + Namens-Sentinel)');

  {
    const gts = Date.now();
    const gcanon = `space-cloud-folder-key-get-all|${SPACE_ID}|${MEMBER}|${gts}`;
    const gsig = await signCanonical(memberIdent.privateKey, gcanon);
    const gparams = new URLSearchParams({
      space_id: SPACE_ID, recipient_device_id: MEMBER,
      timestamp: String(gts), signature: gsig,
    });
    const res = await fetch(`${BASE}/space-cloud-folder-key?${gparams.toString()}`, {
      headers: { 'x-aregoland-id': MEMBER },
    });
    assertJsonContentType(res, '418i: get-all folder-keys');
    assertEq(res.status, 200, '418i: get-all status');
    const keysBody = await res.json();
    assertEq(keysBody.folder_id, null, '418i: get-all folder_id null (Raum-weit)');
    assertEq(keysBody.keys.length, 2, '418i: beide Blobs in einem Abruf');
    assertTrue(keysBody.keys.every((k) => typeof k.folder_id === 'string' && k.folder_id),
      '418i: jeder Blob trägt folder_id-Label');
    assertTrue(keysBody.keys.some((k) => k.folder_id === NAME_SENTINEL),
      '418i: Namens-Sentinel im Catch-up enthalten');
    console.log('  ✓ 418i: Catch-up zieht alle Ordner-/Namens-Schlüssel in einem Abruf');
  }

  // ── 2) GET MIT folder_id liefert nur diesen Ordner ──────────────────────
  {
    const gts = Date.now();
    const gcanon = `space-cloud-folder-key-get|${SPACE_ID}|${FOLDER_ID}|${MEMBER}|${gts}`;
    const gsig = await signCanonical(memberIdent.privateKey, gcanon);
    const gparams = new URLSearchParams({
      space_id: SPACE_ID, folder_id: FOLDER_ID, recipient_device_id: MEMBER,
      timestamp: String(gts), signature: gsig,
    });
    const res = await fetch(`${BASE}/space-cloud-folder-key?${gparams.toString()}`, {
      headers: { 'x-aregoland-id': MEMBER },
    });
    assertEq(res.status, 200, 'get-by-folder status');
    const body = await res.json();
    assertEq(body.folder_id, FOLDER_ID, 'get-by-folder echoes folder_id');
    assertEq(body.keys.length, 1, 'get-by-folder nur ein Blob');
    assertEq(body.keys[0].folder_id, FOLDER_ID, 'get-by-folder Blob-Label stimmt');
    console.log('  ✓ GET mit folder_id liefert nur die Blobs des einen Ordners');
  }

  // ── 3) Negativ-Pfade ────────────────────────────────────────────────────

  // 3a) Caller != recipient → 403.
  {
    const gts = Date.now();
    const gcanon = `space-cloud-folder-key-get-all|${SPACE_ID}|${MEMBER}|${gts}`;
    const gsig = await signCanonical(memberIdent.privateKey, gcanon);
    const gparams = new URLSearchParams({
      space_id: SPACE_ID, recipient_device_id: MEMBER,
      timestamp: String(gts), signature: gsig,
    });
    const res = await fetch(`${BASE}/space-cloud-folder-key?${gparams.toString()}`, {
      headers: { 'x-aregoland-id': FOUNDER }, // anderer Caller als recipient
    });
    assertEq(res.status, 403, 'recipient-mismatch status');
    assertEq((await res.json()).error, 'recipient_mismatch', 'recipient-mismatch error');
    console.log('  ✓ Negativ: Caller != recipient → 403');
  }

  // 3b) Falsche Signatur → 401.
  {
    const gts = Date.now();
    const gsig = await signCanonical(memberIdent.privateKey, 'wrong-data');
    const gparams = new URLSearchParams({
      space_id: SPACE_ID, recipient_device_id: MEMBER,
      timestamp: String(gts), signature: gsig,
    });
    const res = await fetch(`${BASE}/space-cloud-folder-key?${gparams.toString()}`, {
      headers: { 'x-aregoland-id': MEMBER },
    });
    assertEq(res.status, 401, 'bad-signature status');
    assertEq((await res.json()).error, 'invalid_signature', 'bad-signature error');
    console.log('  ✓ Negativ: falsche Signatur → 401');
  }

  // 3c) set_by != Caller beim POST → 401.
  {
    const sts = Date.now();
    const scanon = `space-cloud-folder-key-set|${SPACE_ID}|${FOLDER_ID}|k-x|${FOUNDER}|${sts}`;
    const ssig = await signCanonical(founderIdent.privateKey, scanon);
    const res = await fetch(`${BASE}/space-cloud-folder-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': MEMBER }, // Caller != set_by
      body: JSON.stringify({
        space_id: SPACE_ID, folder_id: FOLDER_ID, key_id: 'k-x', set_by: FOUNDER,
        entries: [{ recipient_device_id: MEMBER, wrapped_blob: 'opaque-x' }],
        signature: ssig, timestamp: sts,
      }),
    });
    assertEq(res.status, 401, 'set_by-mismatch status');
    assertEq((await res.json()).error, 'set_by_mismatch', 'set_by-mismatch error');
    console.log('  ✓ Negativ: set_by != Caller → 401');
  }
}

let failed = false;
try {
  await run();
  console.log('\nAlle Checks erfolgreich.');
} catch (err) {
  failed = true;
  console.error('\nFAIL:', err.message);
  if (childOutput.length) {
    process.stderr.write('--- server output ---\n');
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
