// Smoke-Test für Aufgabe 1254a — Direkt-Download-Link (Card 10.x).
//
// Deckt die Server-Schicht ab: Token-Schema + POST/DELETE/GET share-token
// + WS-Signaling-Bridge unter `/p2p-signal/:token`. Storage-Adapter ist der
// Null-Adapter (S3_BUCKET leer); wir testen den Token-Pfad, keinen echten
// Datei-Brei.
//
//   1) Token erzeugen (1d), erscheint in Liste, Content-Type prüfen
//   2) Token erzeugen mit eigenem TTL und Fingerprint
//   3) Ungültige TTL → 400
//   4) Fremder Caller sieht weder Token noch Liste (Owner-Check)
//   5) Widerrufen → revoked_at gesetzt, idempotent
//   6) WS /p2p-signal/<token> — zwei Peers tauschen Nachrichten aus,
//      Server-Hello enthält Sender-ID + Fingerprint, Bytes laufen durch
//   7) WS gegen unbekanntes Token → close 4404
//   8) WS gegen widerrufenes Token → close 4410
//   9) WS-Frame > 64 KiB → close 4413
//  10) Auth-Negativ: falsche Signatur (401), Skew (401), Owner-Mismatch (401)
//
// Lauf: `node signaling-server/user-cloud-share-token.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-share-token-smoke.db';
const TEST_PORT = '33758';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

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
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet.
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  // 374: nur noch die VOLLE 96-Bit-ID (12 Byte, 24 Hex) zertifiziert sich selbst —
  // Spiegelbild von deriveDeviceIdFromJwk in server.js. Kurze 48-Bit-IDs werden
  // beim WS-Login abgelehnt und könnten nicht online gehen.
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

// 374: Der Server hält keinen Schlüssel-Vorrat mehr — er prüft jede signierte
// HTTP-Anfrage gegen den LIVE im WS-Login bewiesenen, nur im Arbeitsspeicher an
// die offene Verbindung gebundenen Identitäts-Schlüssel (onlineIdentityKeys).
// Eine signierende Identität muss daher per `online()` online gebracht werden und
// die WS-Verbindung bis zum Test-Ende offen halten. `online()` erwartet die
// {id,jwk,priv}-Form; unsere lokale Identität nutzt {deviceId,publicKeyJwk,privateKey}.
const sockets = [];
async function bringOnline(id) {
  sockets.push(await online(TEST_PORT, {
    id: id.deviceId, jwk: id.publicKeyJwk, priv: id.privateKey,
  }));
}

// Test-Datei via Folder+Upload-URL+Commit anlegen — vollständiger Pfad statt
// DB-Direkteinträge, damit die Owner-Beziehung sauber etabliert ist.
async function createTestFile(owner, identity) {
  let ts = Date.now();
  let canonical = `cloud-folder-create|${owner}|tmp||${ts}`;
  let sig = await signCanonical(identity.privateKey, canonical);
  let res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, name: 'tmp', signature: sig, timestamp: ts }),
  });
  assertEq(res.status, 200, 'folder create status');
  const folder = (await res.json()).folder;

  ts = Date.now();
  canonical = `cloud-file-upload-url|${owner}|${folder.id}|${ts}`;
  sig = await signCanonical(identity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner, folder_id: folder.id,
      mime_type: 'application/octet-stream',
      signature: sig, timestamp: ts,
    }),
  });
  const uploadPayload = await res.json();
  // Null-Adapter (S3_BUCKET leer) → 500 / `upload_url_failed`. Wir simulieren
  // dann den committen Pfad mit manuell konstruiertem file_id/storage_key
  // (selbes Muster wie user-cloud.smoke.mjs Step 3).
  const fileId = uploadPayload.file_id || `cfile-share-token-${Date.now()}`;
  const storageKey = uploadPayload.storage_key || `user-cloud/${owner}/${fileId}`;

  ts = Date.now();
  canonical = `cloud-file-commit|${owner}|${fileId}|${folder.id}|${storageKey}|||${ts}`;
  sig = await signCanonical(identity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner, folder_id: folder.id, file_id: fileId,
      name: 'tmp.bin',
      mime_type: 'application/octet-stream', size_bytes: 1,
      storage_key: storageKey,
      storage_provider: '',
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'commit status');
  return fileId;
}

async function run() {
  await waitForReady();

  const ownerIdentity = await generateIdentity();
  const strangerIdentity = await generateIdentity();
  const OWNER = ownerIdentity.deviceId;
  const STRANGER = strangerIdentity.deviceId;
  await bringOnline(ownerIdentity);
  await bringOnline(strangerIdentity);

  const FILE_ID = await createTestFile(OWNER, ownerIdentity);
  console.log('  ✓ Vorbedingung: Testdatei angelegt');

  // ── 1) Token erzeugen (1d) ──────────────────────────────────────────────
  let ts = Date.now();
  let ttlMs = 86_400_000;
  let canonical = `cloud-share-token-create|${FILE_ID}|${OWNER}|${ttlMs}|${ts}`;
  let sig = await signCanonical(ownerIdentity.privateKey, canonical);
  let res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, ttl_ms: ttlMs, signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'POST share-token (1d)');
  assertEq(res.status, 200, 'POST share-token (1d) status');
  const tokenA = await res.json();
  assertTrue(typeof tokenA.token === 'string' && tokenA.token.length >= 40, 'token format');
  assertEq(tokenA.file_id, FILE_ID, 'token file_id');
  assertEq(tokenA.sender_device_id, OWNER, 'token sender');
  assertEq(tokenA.revoked_at, null, 'token not revoked');
  const expA = Date.parse(tokenA.expires_at);
  assertTrue(Math.abs(expA - (Date.now() + ttlMs)) < 5000, 'expires_at ~now+1d');
  console.log('  ✓ Token erzeugen (1d)');

  // ── 2) Token mit eigenem TTL + Fingerprint ──────────────────────────────
  ts = Date.now();
  ttlMs = 3_600_000;
  canonical = `cloud-share-token-create|${FILE_ID}|${OWNER}|${ttlMs}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({
      owner: OWNER, ttl_ms: ttlMs,
      sender_pubkey_fingerprint: 'fp:abc123',
      signature: sig, timestamp: ts,
    }),
  });
  assertEq(res.status, 200, 'POST share-token (custom) status');
  const tokenB = await res.json();
  assertEq(tokenB.sender_pubkey_fingerprint, 'fp:abc123', 'fingerprint round-trips');
  console.log('  ✓ Token erzeugen (custom TTL + Fingerprint)');

  // ── 3) Ungültige TTL ────────────────────────────────────────────────────
  ts = Date.now();
  const badTtl = 0;
  canonical = `cloud-share-token-create|${FILE_ID}|${OWNER}|${badTtl}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, ttl_ms: badTtl, signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'POST share-token (bad ttl)');
  assertEq(res.status, 400, 'POST share-token bad ttl → 400');
  console.log('  ✓ Ungültige TTL abgelehnt');

  // ── 4) Auth-Negativ-Pfade ───────────────────────────────────────────────
  // Header fehlt
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner: OWNER, ttl_ms: 86_400_000, signature: 'AAAA', timestamp: Date.now() }),
  });
  assertEq(res.status, 401, 'no header → 401');

  // Owner-Mismatch
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
    body: JSON.stringify({ owner: OWNER, ttl_ms: 86_400_000, signature: 'AAAA', timestamp: Date.now() }),
  });
  assertEq(res.status, 401, 'owner mismatch → 401');

  // Skew
  ts = Date.now() - 5 * 60_000;
  canonical = `cloud-share-token-create|${FILE_ID}|${OWNER}|86400000|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, ttl_ms: 86_400_000, signature: sig, timestamp: ts }),
  });
  assertEq(res.status, 401, 'skew → 401');

  // Falsche Signatur (mit Stranger-Key signiert)
  ts = Date.now();
  canonical = `cloud-share-token-create|${FILE_ID}|${OWNER}|86400000|${ts}`;
  sig = await signCanonical(strangerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, ttl_ms: 86_400_000, signature: sig, timestamp: ts }),
  });
  assertEq(res.status, 401, 'bad signature → 401');
  console.log('  ✓ Auth-Negativ-Pfade (no-header / owner / skew / bad-sig)');

  // ── 5) GET Liste pro Datei ──────────────────────────────────────────────
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-tokens`, {
    headers: { 'x-aregoland-id': OWNER },
  });
  assertJsonContentType(res, 'GET share-tokens');
  assertEq(res.status, 200, 'GET share-tokens status');
  let listData = await res.json();
  assertEq(listData.tokens.length, 2, 'two tokens listed');
  assertTrue(listData.tokens.some((t) => t.token === tokenA.token), 'tokenA in list');
  assertTrue(listData.tokens.some((t) => t.token === tokenB.token), 'tokenB in list');
  console.log('  ✓ GET Liste');

  // Stranger darf nichts sehen
  res = await fetch(`${BASE}/user-cloud-file/${FILE_ID}/share-tokens`, {
    headers: { 'x-aregoland-id': STRANGER },
  });
  assertEq(res.status, 404, 'stranger GET → 404');
  console.log('  ✓ Fremder Caller bekommt 404');

  // ── 6) Token widerrufen ─────────────────────────────────────────────────
  ts = Date.now();
  canonical = `cloud-share-token-revoke|${tokenA.token}|${OWNER}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/share-token/${encodeURIComponent(tokenA.token)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: sig, timestamp: ts }),
  });
  assertJsonContentType(res, 'DELETE share-token');
  assertEq(res.status, 200, 'DELETE share-token status');
  const revokeData = await res.json();
  assertTrue(typeof revokeData.revoked_at === 'string', 'revoked_at returned');

  // Idempotent
  ts = Date.now();
  canonical = `cloud-share-token-revoke|${tokenA.token}|${OWNER}|${ts}`;
  sig = await signCanonical(ownerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/share-token/${encodeURIComponent(tokenA.token)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': OWNER },
    body: JSON.stringify({ owner: OWNER, signature: sig, timestamp: ts }),
  });
  assertEq(res.status, 200, 'DELETE idempotent → 200');
  const revoke2 = await res.json();
  assertEq(revoke2.revoked_at, revokeData.revoked_at, 'revoked_at stable on second call');

  // Stranger darf nicht widerrufen
  ts = Date.now();
  canonical = `cloud-share-token-revoke|${tokenB.token}|${STRANGER}|${ts}`;
  sig = await signCanonical(strangerIdentity.privateKey, canonical);
  res = await fetch(`${BASE}/share-token/${encodeURIComponent(tokenB.token)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
    body: JSON.stringify({ owner: STRANGER, signature: sig, timestamp: ts }),
  });
  assertEq(res.status, 403, 'stranger DELETE → 403');
  console.log('  ✓ Widerrufen + idempotent + Owner-Check');

  // ── 7) WS /p2p-signal/<token> — zwei Peers tauschen Nachrichten ─────────
  // Wir verwenden tokenB (noch aktiv).
  const wsA = new WebSocket(`${WS_URL}/p2p-signal/${tokenB.token}`);
  const wsAMsgs = [];
  wsA.on('message', (raw) => wsAMsgs.push(raw.toString('utf8')));
  await new Promise((r, j) => { wsA.once('open', r); wsA.once('error', j); });
  await new Promise((r) => setTimeout(r, 100));
  const helloA = JSON.parse(wsAMsgs[0]);
  assertEq(helloA.type, 'p2p_signal_ready', 'hello type');
  assertEq(helloA.file_id, FILE_ID, 'hello file_id');
  assertEq(helloA.sender_device_id, OWNER, 'hello sender');
  assertEq(helloA.sender_pubkey_fingerprint, 'fp:abc123', 'hello fingerprint');
  assertEq(helloA.peer_count, 1, 'hello peer_count');

  const wsB = new WebSocket(`${WS_URL}/p2p-signal/${tokenB.token}`);
  const wsBMsgs = [];
  wsB.on('message', (raw) => wsBMsgs.push(raw.toString('utf8')));
  await new Promise((r, j) => { wsB.once('open', r); wsB.once('error', j); });
  await new Promise((r) => setTimeout(r, 150));
  assertTrue(wsBMsgs.length >= 1, 'wsB got hello');
  // wsA bekommt peer_joined
  const joined = wsAMsgs.find((m) => m.includes('p2p_signal_peer_joined'));
  assertTrue(joined, 'wsA got peer_joined');

  // wsA → wsB Nachricht
  wsA.send(JSON.stringify({ type: 'offer', sdp: 'fake-sdp' }));
  await new Promise((r) => setTimeout(r, 150));
  const forwarded = wsBMsgs.find((m) => m.includes('fake-sdp'));
  assertTrue(forwarded, 'wsB received offer from wsA');

  // wsB → wsA Nachricht
  wsB.send(JSON.stringify({ type: 'answer', sdp: 'fake-answer' }));
  await new Promise((r) => setTimeout(r, 150));
  const forwarded2 = wsAMsgs.find((m) => m.includes('fake-answer'));
  assertTrue(forwarded2, 'wsA received answer from wsB');

  wsB.close();
  await new Promise((r) => setTimeout(r, 150));
  const leftMsg = wsAMsgs.find((m) => m.includes('p2p_signal_peer_left'));
  assertTrue(leftMsg, 'wsA got peer_left');
  wsA.close();
  await new Promise((r) => setTimeout(r, 100));
  console.log('  ✓ WS-Bridge: hello, peer_joined, Nachrichten-Relay, peer_left');

  // ── 8) WS gegen unbekanntes Token ──────────────────────────────────────
  const wsUnknown = new WebSocket(`${WS_URL}/p2p-signal/${'a'.repeat(43)}`);
  const closeUnknown = await new Promise((r) => {
    wsUnknown.once('close', (code, reason) => r({ code, reason: String(reason) }));
    wsUnknown.once('error', () => {});
  });
  assertEq(closeUnknown.code, 4404, 'unknown token close code');
  console.log('  ✓ WS unbekanntes Token → 4404');

  // ── 9) WS gegen widerrufenes Token ─────────────────────────────────────
  const wsRevoked = new WebSocket(`${WS_URL}/p2p-signal/${tokenA.token}`);
  const closeRevoked = await new Promise((r) => {
    wsRevoked.once('close', (code, reason) => r({ code, reason: String(reason) }));
    wsRevoked.once('error', () => {});
  });
  assertEq(closeRevoked.code, 4410, 'revoked token close code');
  console.log('  ✓ WS widerrufenes Token → 4410');

  // ── 10) WS-Frame > 64 KiB ──────────────────────────────────────────────
  const wsBig = new WebSocket(`${WS_URL}/p2p-signal/${tokenB.token}`);
  await new Promise((r, j) => { wsBig.once('open', r); wsBig.once('error', j); });
  await new Promise((r) => setTimeout(r, 100));
  // Frame >64 KiB
  const big = 'x'.repeat(65_600);
  wsBig.send(big);
  const closeBig = await new Promise((r) => {
    wsBig.once('close', (code, reason) => r({ code, reason: String(reason) }));
    wsBig.once('error', () => {});
  });
  assertEq(closeBig.code, 4413, 'big frame close code');
  console.log('  ✓ WS Frame >64 KiB → 4413');

  // ── 11) WS-Pfad-Format ─────────────────────────────────────────────────
  const wsBad = new WebSocket(`${WS_URL}/p2p-signal/abc`); // zu kurz
  const closeBad = await new Promise((r) => {
    wsBad.once('close', (code, reason) => r({ code, reason: String(reason) }));
    wsBad.once('error', () => {});
  });
  assertEq(closeBad.code, 4400, 'bad path close code');
  console.log('  ✓ WS schlechtes Pfad-Format → 4400');

  console.log('\nAlle Smoke-Tests OK.');
}

run()
  .then(() => { try { for (const s of sockets) s.close(); } catch {} child.kill(); process.exit(0); })
  .catch((err) => {
    process.stderr.write(`\nSmoke-Test fehlgeschlagen: ${err.message}\n${err.stack}\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
    try { for (const s of sockets) s.close(); } catch {}
    child.kill();
    process.exit(1);
  });
