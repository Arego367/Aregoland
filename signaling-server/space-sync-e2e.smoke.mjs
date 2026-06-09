// Smoke-Test für Aufgabe 366c (Server-vs-P2P-Audit 366) — E2E-Verschlüsselung
// des Haus-Voll-Syncs (`/space-sync`).
//
// Bringt den Signaling-Server in einem Sub-Prozess hoch und prüft:
//
//  1. Verschlüsselter Pfad: POST /space-sync mit `enc`-Envelope + Klartext-
//     `space_id` wird als `type:'space_sync_enc'` an den Ziel-User relayt — der
//     `enc`-Blob kommt UNVERÄNDERT an, und es leckt KEIN Klartext (kein
//     `members`, kein `payload`, kein `is_child`).
//  2. Fail-closed: POST /space-sync ohne Session-Token → 401 (240e bleibt).
//  3. Legacy-Klartext-Pfad (Alt-Clients vor 366c): POST mit `payload` wird
//     weiter als `type:'space_sync'` mit Mitgliederliste relayt (Abwärtskompat).
//  4. Bad request: weder `payload` noch `enc` → 400.
//
// Lauf: `node signaling-server/space-sync-e2e.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-sync-e2e-smoke.db';
const TEST_PORT = '33741';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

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
child.on('exit', (code) => {
  if (code !== null && code !== 0) {
    process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  }
});

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const res = await fetch(`${BASE}/api/health`); if (res.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) { if (!cond) throw new Error(`assertion failed: ${label}`); }

async function generateDaemonIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
  };
}
async function signWithDaemonKey(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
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
function openWs() {
  return new Promise((r, j) => {
    const ws = new WebSocket(WS_URL);
    ws.once('open', () => r(ws));
    ws.once('error', j);
  });
}
function collectMessages(ws, durationMs = 400) {
  return new Promise((resolve) => {
    const arr = [];
    const on = (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(arr); }, durationMs);
  });
}
// Signierter User-Auth-Handshake (authOwner) — ws offen halten + Session-Token.
async function signedUserAuthCapture(deviceId, identity) {
  const ws = await openWs();
  const ts = Date.now();
  const signature = await signWithDaemonKey(identity.privateKey, `${deviceId}auth${ts}`);
  ws.send(JSON.stringify({ type: 'auth', deviceId, publicKeyJwk: identity.publicKeyJwk, signature, timestamp: ts }));
  const initial = await collectMessages(ws, 300);
  const authOk = initial.find((m) => m.type === 'auth_ok');
  return { ws, sessionToken: authOk?.session_token ?? null };
}

async function run() {
  await waitForReady();

  const SPACE_ID = 'sp-sync-e2e-366c';

  const senderIdentity = await generateDaemonIdentity();
  const SENDER = await deriveDeviceId(senderIdentity.publicKeyJwk);
  const targetIdentity = await generateDaemonIdentity();
  const TARGET = await deriveDeviceId(targetIdentity.publicKeyJwk);

  // Sender authentifizieren → Session-Token; Ziel authentifizieren → online + lauschen.
  const { ws: senderWs, sessionToken } = await signedUserAuthCapture(SENDER, senderIdentity);
  assertTrue(!!sessionToken, 'sender got session_token');
  const { ws: targetWs } = await signedUserAuthCapture(TARGET, targetIdentity);

  // — 1. Verschlüsselter Pfad: enc-Envelope wird opak relayt —
  const enc = {
    v: 1,
    sender_device_id: SENDER,
    signal_message: { type: 3, body: 'QkFTRTY0LUNJUEhFUlRFWFQtT1BBUVVF' },
  };
  let received = collectMessages(targetWs, 600);
  let res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc }),
  });
  assertEq(res.status, 200, 'enc space-sync status');
  let msgs = await received;
  const encMsg = msgs.find((m) => m.type === 'space_sync_enc');
  assertTrue(!!encMsg, 'target received space_sync_enc');
  assertEq(encMsg.space_id, SPACE_ID, 'enc msg carries clear space_id');
  assertEq(JSON.stringify(encMsg.enc), JSON.stringify(enc), 'enc blob relayed unchanged');
  // Kein Klartext-Leck:
  assertTrue(encMsg.members === undefined, 'no cleartext members in enc relay');
  assertTrue(encMsg.payload === undefined, 'no cleartext payload in enc relay');
  assertTrue(encMsg.is_child === undefined, 'no is_child injected on enc relay');
  // Auch keine space_sync-Klartext-Nachricht parallel:
  assertTrue(!msgs.find((m) => m.type === 'space_sync'), 'enc path emits no cleartext space_sync');

  // — 2. Fail-closed ohne Token —
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc }),
  });
  assertEq(res.status, 401, 'space-sync without token → 401 (fail-closed)');

  // — 3. Legacy-Klartext-Pfad (Abwärtskompat) —
  const legacyPayload = {
    space_id: SPACE_ID,
    name: 'Legacy Haus',
    description: '',
    template: 'community',
    color: 'from-purple-600 to-fuchsia-500',
    founderId: SENDER,
    members: [{ deviceId: SENDER, displayName: 'Sender', role: 'founder' }],
    channels: [],
    customRoles: [],
    tags: [],
    visibility: 'private',
  };
  received = collectMessages(targetWs, 600);
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, payload: legacyPayload }),
  });
  assertEq(res.status, 200, 'legacy space-sync status');
  msgs = await received;
  const legacyMsg = msgs.find((m) => m.type === 'space_sync');
  assertTrue(!!legacyMsg, 'target received legacy space_sync');
  assertEq(legacyMsg.space_id, SPACE_ID, 'legacy msg carries space_id');
  assertTrue(Array.isArray(legacyMsg.members) && legacyMsg.members.length === 1, 'legacy members relayed');

  // — 4. Bad request: weder payload noch enc —
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID }),
  });
  assertEq(res.status, 400, 'space-sync without payload/enc → 400');

  senderWs.close();
  targetWs.close();
  console.log('space-sync-e2e smoke: all assertions passed ✓');
}

run()
  .then(() => { child.kill('SIGTERM'); setTimeout(() => process.exit(0), 200); })
  .catch((err) => {
    process.stderr.write(`\nspace-sync-e2e smoke FAILED: ${err.stack || err}\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
    child.kill('SIGTERM');
    setTimeout(() => process.exit(1), 200);
  });
