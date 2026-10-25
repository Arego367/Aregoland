// Smoke-Test für Aufgabe 1217 Sub b — SSH-Style-Pairing (Card 6.73).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch,
// dann happy-path-Test:
//   Daemon-Simulation generiert ECDSA-Keypair + Token, ruft /space-node/announce
//   (signiert) → Status pending → UI-Simulation registriert User-Pubkey per
//   WS-Auth und ruft /space-node/claim (signiert, mit x-aregoland-id) → Daemon
//   erfährt seine Node.id via /space-node/announce-status → Liste enthält den
//   Knoten → Daemon authentifiziert seine WebSocket via `node_auth` → Knoten
//   widerrufen (signiert) → leere Liste → audit-Liste mit include_revoked.
// 3510al: the claim is a proposal; the node confirms it signed (/space-node/confirm)
// — wrong key, other house, stale or unknown are refused and create nothing.
// Plus Negativ-Pfade: zweites Claimen 409, Claim auf unbekannten Token 404,
// Announce ohne public_key 400, public_key-Format-Fehler 400, node_auth mit
// falscher Signatur 4003.
//
// Aufgabe 1220b (Audit 1218 Befund B): Auth-Negativ-Pfade für announce/claim/
// DELETE — fehlender Header, fehlende Signatur, falsche Signatur, Skew → 401.
//
// Lauf: `node signaling-server/space-node.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { verankereHaus, gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-node-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1273 Schritt R: Der Server nimmt einen Knoten nur noch vom GRÜNDER des Hauses
// an. Der Gründer muss also VOR dem Start feststehen — seine Stufe kommt per
// Hand-Freischaltung, sonst scheitert schon der Anker-Weg am Alters-Riegel.
const founderIdentity = await generateDaemonIdentity();
const FOUNDER = await deriveDeviceId(founderIdentity.publicKeyJwk);

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [FOUNDER]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try {
      const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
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

function generateToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

async function generateDaemonIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
  };
}

async function signWithDaemonKey(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data)
  );
  return Buffer.from(sig).toString('base64');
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
  // 374: Server zertifiziert nur die volle 96-Bit-ID (12 Byte, 2-Byte-Gruppen).
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

// 1220b: User-Identity-Simulation für claim/revoke. Server prüft via
// verifyEcdsaSignature → liest pubkey aus user_directory. Eintrag legen wir
// per WS-Auth mit publicKeyJwk an (Live-Pfad). Aufgabe 288: nur mit Eigentümer-
// Nachweis (Signatur über `<id>auth<ts>`) wird der Schlüssel gesetzt.
// 374: Bringt eine Identität per WS-Login ONLINE und hält die Verbindung offen.
// Der Server prüft signierte HTTP-Anfragen (claim/revoke/list) gegen den LIVE im
// WS-Login bewiesenen, nur im Arbeitsspeicher an die offene Verbindung
// gebundenen Schlüssel — der Socket muss bis zum Test-Ende offen bleiben.
const sockets = [];
async function registerUserPubkey(deviceId, identity) {
  sockets.push(await online(TEST_PORT, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }));
}

// Audit 248b: GET /space-nodes ist signatur-gegatet. Signatur über
// `list-nodes|<space_id>|<device_id>|<ts>` mit dem User-Identity-Key.
async function listNodes(spaceId, identity, deviceId, { includeRevoked = false } = {}) {
  const ts = Date.now();
  const sig = await signWithDaemonKey(identity.privateKey, `list-nodes|${spaceId}|${deviceId}|${ts}`);
  const u = new URL(`${BASE}/space-nodes`);
  u.searchParams.set('space_id', spaceId);
  // 2957g: the proof travels in headers only (the query fallback is gone).
  if (includeRevoked) u.searchParams.set('include_revoked', '1');
  return fetch(u.toString(), { headers: { 'x-aregoland-id': deviceId, 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts) } });
}

async function run() {
  await waitForReady();

  const SPACE_ID = gebundeneHausKennung(FOUNDER, 'sp-smoke-1217b');
  const ROOMS = ['room-public-stream', 'room-fans-only'];

  // 1. Daemon generiert Token + Keypair; die Gründer-Identity steht schon (oben,
  //    vor dem Server-Start — sie muss in der Hand-Freischaltung stehen).
  const identity = await generateDaemonIdentity();
  await registerUserPubkey(FOUNDER, founderIdentity);
  const token = generateToken();

  // 1273 Schritt R: Das Haus verankern, bevor ein Knoten gebunden wird. Ohne
  // Anker kennt der Server keinen Gründer und lehnt das Binden ab — wie in der
  // App auch, wo `initSpaceSubscription` bei jedem Öffnen läuft.
  await verankereHaus(BASE, SPACE_ID, FOUNDER, founderIdentity);

  // 2. Daemon ruft /space-node/announce auf — pending-Claim wird angelegt.
  //    Signatur über `announce|<token>|<ts>` mit dem Daemon-Identity-Key (1220b).
  let announceTs = Date.now();
  let announceSig = await signWithDaemonKey(identity.privateKey, `announce|${token}|${announceTs}`);
  let res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token,
      public_key: identity.publicKeyJwk,
      label: 'Disney-NAS (daemon)',
      signature: announceSig,
      timestamp: announceTs,
    }),
  });
  assertEq(res.status, 200, 'announce status');
  assertJsonContentType(res, 'announce content-type');
  const announceResp = await res.json();
  assertEq(announceResp.ok, true, 'announce ok');
  assertEq(announceResp.ttl_seconds, 600, 'announce ttl 10 min');

  // 3. Daemon pollt — Status pending bis UI claimt
  res = await fetch(`${BASE}/space-node/announce-status?token=${encodeURIComponent(token)}`);
  assertEq(res.status, 200, 'announce-status pending HTTP');
  assertJsonContentType(res, 'announce-status pending content-type');
  let statusResp = await res.json();
  assertEq(statusResp.status, 'pending', 'announce-status pending');

  // 4. UI-Simulation ruft /space-node/claim — bindet pending-Claim an Space.
  //    x-aregoland-id-Header + Signatur über
  //    `claim|<token>|<space_id>|<device_id>|<ts>` (1220b).
  let claimTs = Date.now();
  let claimSig = await signWithDaemonKey(
    founderIdentity.privateKey,
    `claim|${token}|${SPACE_ID}|${FOUNDER}|${claimTs}`,
  );
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      token,
      space_id: SPACE_ID,
      scoped_rooms: ROOMS,
      label: 'Disney-NAS',
      claimed_by: FOUNDER,
      signature: claimSig,
      timestamp: claimTs,
      propose: true,
    }),
  });
  assertEq(res.status, 200, 'claim status');
  assertJsonContentType(res, 'claim content-type');
  const claimResp = await res.json();
  assertEq(claimResp.ok, true, 'claim ok');
  // 3510al: the claim only PROPOSES the house — no node yet.
  assertEq(claimResp.awaiting_confirm, true, 'claim is a proposal');
  assertTrue(!claimResp.node, 'claim creates no node');
  res = await fetch(`${BASE}/space-node/announce-status?token=${encodeURIComponent(token)}`);
  assertEq((await res.json()).status, 'pending', 'still pending until the node confirms');

  // 4b. 3510al: the node confirms. A wrong signature, another house than the
  //     proposal, a stale timestamp — refused, and nothing is created.
  res = await confirmNodeClaim(BASE, { token, spaceId: SPACE_ID, nodePrivateKey: founderIdentity.privateKey });
  assertEq(res.status, 401, 'confirm signed with another key → 401');
  assertEq((await res.json()).error, 'invalid_signature', 'confirm wrong key error');
  res = await confirmNodeClaim(BASE, { token, spaceId: SPACE_ID + 'x', nodePrivateKey: identity.privateKey });
  assertEq(res.status, 409, 'confirm for another house → 409');
  assertEq((await res.json()).error, 'no_matching_proposal', 'confirm other house error');
  res = await confirmNodeClaim(BASE, { token, spaceId: SPACE_ID, nodePrivateKey: identity.privateKey, timestamp: Date.now() - 120_000 });
  assertEq(res.status, 401, 'confirm with a stale timestamp → 401');
  res = await confirmNodeClaim(BASE, { token: generateToken(), spaceId: SPACE_ID, nodePrivateKey: identity.privateKey });
  assertEq(res.status, 404, 'confirm of an unknown token → 404');
  res = await fetch(`${BASE}/space-node/announce-status?token=${encodeURIComponent(token)}`);
  assertEq((await res.json()).status, 'pending', 'refused confirms created nothing');

  res = await confirmNodeClaim(BASE, { token, spaceId: SPACE_ID, nodePrivateKey: identity.privateKey });
  assertEq(res.status, 200, 'confirm status');
  const node = (await res.json()).node;
  assertTrue(typeof node.id === 'string' && node.id.startsWith('node-'), 'node.id format');
  assertEq(node.space_id, SPACE_ID, 'node.space_id');
  assertEq(node.label, 'Disney-NAS', 'node.label override');
  assertEq(JSON.stringify(node.scoped_rooms), JSON.stringify(ROOMS), 'node.scoped_rooms');
  assertEq(node.status, 'active', 'node.status');
  assertEq(node.kind, 'main', '3400fh: a node that names no kind is born main');
  res = await confirmNodeClaim(BASE, { token, spaceId: SPACE_ID, nodePrivateKey: identity.privateKey });
  assertEq(res.status, 409, 'second confirm → 409');

  // 5. Daemon-Polling sieht jetzt 'claimed' mit Node-Daten
  res = await fetch(`${BASE}/space-node/announce-status?token=${encodeURIComponent(token)}`);
  statusResp = await res.json();
  assertEq(statusResp.status, 'claimed', 'announce-status claimed');
  assertEq(statusResp.node.id, node.id, 'announce-status node.id');
  assertEq(statusResp.node.space_id, SPACE_ID, 'announce-status node.space_id');

  // 6. Zweiter Claim desselben Tokens → 409. Signiert wie der erste.
  let claimTs2 = Date.now();
  let claimSig2 = await signWithDaemonKey(
    founderIdentity.privateKey,
    `claim|${token}|${SPACE_ID}|${FOUNDER}|${claimTs2}`,
  );
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      token, space_id: SPACE_ID, claimed_by: FOUNDER,
      signature: claimSig2, timestamp: claimTs2,
    }),
  });
  assertEq(res.status, 409, 'second claim must be 409');
  assertJsonContentType(res, 'second claim content-type');
  const conflictResp = await res.json();
  assertEq(conflictResp.error, 'token_already_claimed', 'second claim error code');

  // 7. Liste (frisch geclaimed, noch keine WS-Auth → is_online === false)
  res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
  assertEq(res.status, 200, 'list status');
  assertJsonContentType(res, 'list content-type');
  const listResp = await res.json();
  assertEq(listResp.nodes.length, 1, 'list length');
  assertEq(listResp.nodes[0].id, node.id, 'list contains our node');
  assertEq(listResp.nodes[0].is_online, false, 'is_online false before auth');

  // 8. Daemon authentifiziert seine WebSocket via node_auth
  const ws = new WebSocket(WS_URL);
  await new Promise((r) => ws.once('open', r));
  const ts = Date.now();
  const sig = await signWithDaemonKey(identity.privateKey, `node-auth|${node.id}|${ts}`);
  ws.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts, signature: sig }));
  const authResp = await new Promise((r, j) => {
    const timer = setTimeout(() => j(new Error('node_auth timeout')), 3000);
    ws.once('message', (raw) => {
      clearTimeout(timer);
      r(JSON.parse(raw.toString()));
    });
  });
  assertEq(authResp.type, 'node_auth_ok', 'node_auth_ok type');
  assertEq(authResp.node_id, node.id, 'node_auth_ok node_id');
  assertEq(authResp.space_id, SPACE_ID, 'node_auth_ok space_id');

  // 8b. 1217c: Knoten ist jetzt online → is_online === true
  res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
  const listAfterAuth = await res.json();
  assertEq(listAfterAuth.nodes[0].is_online, true, 'is_online true after auth');

  ws.close();
  // Warten bis Server den Disconnect verarbeitet hat
  await new Promise((r) => setTimeout(r, 200));
  res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
  const listAfterClose = await res.json();
  assertEq(listAfterClose.nodes[0].is_online, false, 'is_online false after close');

  // 9. Falsche Signatur → node_auth_error + close 4003
  const ws2 = new WebSocket(WS_URL);
  await new Promise((r) => ws2.once('open', r));
  ws2.send(JSON.stringify({
    type: 'node_auth',
    node_id: node.id,
    timestamp: Date.now(),
    signature: Buffer.from('badbadbad').toString('base64'),
  }));
  const authErr = await new Promise((r, j) => {
    const timer = setTimeout(() => j(new Error('node_auth error timeout')), 3000);
    ws2.once('message', (raw) => {
      clearTimeout(timer);
      r(JSON.parse(raw.toString()));
    });
  });
  assertEq(authErr.type, 'node_auth_error', 'node_auth_error on bad sig');
  assertEq(authErr.error, 'invalid_signature', 'node_auth_error reason');
  await new Promise((r) => ws2.once('close', r));

  // 9b. Audit 248b: ein FREMDER, aber gültiger Nutzer (nicht der Claimer) darf
  //     NICHT widerrufen → 403 not_node_claimer. Signatur ist gültig (beweist
  //     nur Identität), die Berechtigung am Knoten fehlt.
  const strangerIdentity = await generateDaemonIdentity();
  const STRANGER = await deriveDeviceId(strangerIdentity.publicKeyJwk);
  await registerUserPubkey(STRANGER, strangerIdentity);
  let strangerTs = Date.now();
  let strangerSig = await signWithDaemonKey(
    strangerIdentity.privateKey,
    `revoke|${node.id}|${STRANGER}|${strangerTs}`,
  );
  res = await fetch(`${BASE}/space-node/${encodeURIComponent(node.id)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': STRANGER },
    body: JSON.stringify({ revoked_by: STRANGER, signature: strangerSig, timestamp: strangerTs }),
  });
  assertEq(res.status, 403, 'stranger revoke must be 403');
  assertJsonContentType(res, 'stranger revoke content-type');
  const strangerResp = await res.json();
  assertEq(strangerResp.error, 'not_node_claimer', 'stranger revoke error code');

  // 9c. Audit 248b: der Knoten ist nach dem Fremd-Versuch noch aktiv.
  res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
  const listAfterStranger = await res.json();
  assertEq(listAfterStranger.nodes.length, 1, 'node still active after stranger revoke');
  assertEq(listAfterStranger.nodes[0].status, 'active', 'node still active status');

  // 10. Widerruf — x-aregoland-id-Header + Signatur über
  //     `revoke|<node_id>|<device_id>|<ts>` (1220b). Nur der Claimer (FOUNDER).
  let revokeTs = Date.now();
  let revokeSig = await signWithDaemonKey(
    founderIdentity.privateKey,
    `revoke|${node.id}|${FOUNDER}|${revokeTs}`,
  );
  res = await fetch(`${BASE}/space-node/${encodeURIComponent(node.id)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({ revoked_by: FOUNDER, signature: revokeSig, timestamp: revokeTs }),
  });
  assertEq(res.status, 200, 'delete status');
  assertJsonContentType(res, 'delete content-type');
  const delResp = await res.json();
  assertEq(delResp.status, 'revoked', 'delete revoked');

  // 11. Liste leer (ohne include_revoked)
  res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
  const listAfter = await res.json();
  assertEq(listAfter.nodes.length, 0, 'list empty after revoke');

  // 12. include_revoked=1 zeigt den Eintrag mit Status revoked
  res = await listNodes(SPACE_ID, founderIdentity, FOUNDER, { includeRevoked: true });
  const listAudit = await res.json();
  assertEq(listAudit.nodes.length, 1, 'audit list contains revoked node');
  assertEq(listAudit.nodes[0].status, 'revoked', 'audit list status revoked');
  assertEq(listAudit.nodes[0].revoked_by, FOUNDER, 'audit list revoked_by');

  // 13. Negativ: claim auf unbekannten Token → 404. Signiert (Auth muss
  //     vorher passieren, sonst landet er bei 401, nicht 404).
  const unknownToken = 'nope-not-a-real-token-just-padding-xyz';
  let unkTs = Date.now();
  let unkSig = await signWithDaemonKey(
    founderIdentity.privateKey,
    `claim|${unknownToken}|${SPACE_ID}|${FOUNDER}|${unkTs}`,
  );
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      token: unknownToken, space_id: SPACE_ID, claimed_by: FOUNDER,
      signature: unkSig, timestamp: unkTs,
    }),
  });
  assertEq(res.status, 404, 'unknown token must be 404');

  // 14. Negativ: announce ohne public_key → 400 (Pflichtfeld vor Auth-Check)
  res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: generateToken() }),
  });
  assertEq(res.status, 400, 'announce missing pubkey must be 400');

  // 15. Negativ: announce mit kaputter JWK → 400 (Format-Check vor Auth)
  res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: generateToken(), public_key: { kty: 'oct', k: 'no' } }),
  });
  assertEq(res.status, 400, 'announce bad jwk must be 400');

  // 16. Negativ: announce mit falschem Token-Format → 400 (Format-Check vor Auth)
  res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'short', public_key: identity.publicKeyJwk }),
  });
  assertEq(res.status, 400, 'announce bad token format must be 400');

  // 16a. 1220b: announce ohne Signatur → 401
  const tokenA = generateToken();
  res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: tokenA, public_key: identity.publicKeyJwk }),
  });
  assertEq(res.status, 401, 'announce without signature must be 401');
  assertJsonContentType(res, 'announce 401 content-type');

  // 16b. 1220b: announce mit falscher Signatur → 401
  res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: tokenA,
      public_key: identity.publicKeyJwk,
      signature: Buffer.from('definitely-not-a-real-sig').toString('base64'),
      timestamp: Date.now(),
    }),
  });
  assertEq(res.status, 401, 'announce bad signature must be 401');

  // 16c. 1220b: announce mit Timestamp-Skew → 401
  const skewTs = Date.now() - 5 * 60_000;
  const skewSig = await signWithDaemonKey(identity.privateKey, `announce|${tokenA}|${skewTs}`);
  res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: tokenA, public_key: identity.publicKeyJwk,
      signature: skewSig, timestamp: skewTs,
    }),
  });
  assertEq(res.status, 401, 'announce timestamp skew must be 401');

  // 16d. 1220b: claim ohne x-aregoland-id-Header → 401
  // (Wir reuse SPACE_ID; Token egal, da Auth vor Token-Lookup greift.)
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: generateToken(), space_id: SPACE_ID, claimed_by: FOUNDER,
      signature: 'x', timestamp: Date.now(),
    }),
  });
  assertEq(res.status, 401, 'claim without x-aregoland-id must be 401');

  // 16e. 1220b: claim mit claimed_by != Header → 401
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      token: generateToken(), space_id: SPACE_ID, claimed_by: 'aid-someone-else',
      signature: 'x', timestamp: Date.now(),
    }),
  });
  assertEq(res.status, 401, 'claim with mismatched claimed_by must be 401');

  // 16f. 1220b: claim mit falscher Signatur → 401
  const tokenC = generateToken();
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      token: tokenC, space_id: SPACE_ID, claimed_by: FOUNDER,
      signature: Buffer.from('not-a-real-sig').toString('base64'),
      timestamp: Date.now(),
    }),
  });
  assertEq(res.status, 401, 'claim bad signature must be 401');

  // 16g. 1220b: DELETE ohne x-aregoland-id-Header → 401
  res = await fetch(`${BASE}/space-node/${encodeURIComponent(node.id)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revoked_by: FOUNDER, signature: 'x', timestamp: Date.now() }),
  });
  assertEq(res.status, 401, 'delete without x-aregoland-id must be 401');

  // 16h. 1220b: DELETE mit falscher Signatur → 401
  res = await fetch(`${BASE}/space-node/${encodeURIComponent(node.id)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
    body: JSON.stringify({
      revoked_by: FOUNDER,
      signature: Buffer.from('still-not-a-sig').toString('base64'),
      timestamp: Date.now(),
    }),
  });
  assertEq(res.status, 401, 'delete bad signature must be 401');

  // 16i. Audit 248b: Liste ohne x-aregoland-id-Header → 401
  res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(SPACE_ID)}`);
  assertEq(res.status, 401, 'list without x-aregoland-id must be 401');
  assertJsonContentType(res, 'list 401 content-type');

  // 16j. Audit 248b: Liste mit Header aber ohne Signatur → 401
  res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(SPACE_ID)}`, {
    headers: { 'x-aregoland-id': FOUNDER },
  });
  assertEq(res.status, 401, 'list without signature must be 401');

  // 16k. Audit 248b: Liste mit falscher Signatur → 401
  {
    const u = new URL(`${BASE}/space-nodes`);
    u.searchParams.set('space_id', SPACE_ID);
    res = await fetch(u.toString(), { headers: {
      'x-aregoland-id': FOUNDER,
      'x-aregoland-signature': Buffer.from('not-a-real-sig').toString('base64'),
      'x-aregoland-timestamp': String(Date.now()),
    } });
  }
  assertEq(res.status, 401, 'list bad signature must be 401');

  // 17. node_auth gegen widerrufenen Knoten → 4004
  const ws3 = new WebSocket(WS_URL);
  await new Promise((r) => ws3.once('open', r));
  const ts3 = Date.now();
  const sig3 = await signWithDaemonKey(identity.privateKey, `node-auth|${node.id}|${ts3}`);
  ws3.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts3, signature: sig3 }));
  const authErr3 = await new Promise((r, j) => {
    const timer = setTimeout(() => j(new Error('node_auth revoked timeout')), 3000);
    ws3.once('message', (raw) => {
      clearTimeout(timer);
      r(JSON.parse(raw.toString()));
    });
  });
  // Audit 248b (Nebenbefund): verifyNodeSignature prüft nur noch die Signatur,
  // der Status-Check liegt im Handler — ein widerrufener Knoten bekommt jetzt
  // deterministisch `node_revoked` statt `invalid_signature`.
  assertEq(authErr3.type, 'node_auth_error', 'node_auth_error on revoked');
  assertEq(authErr3.error, 'node_revoked', 'node_auth_error on revoked is node_revoked');
  await new Promise((r) => ws3.once('close', r));

  // 18. 3400fh: a traffic node is born traffic — at confirm, before any
  //     node_auth — so the list never shows it as main node with a grant line.
  {
    const tIdentity = await generateDaemonIdentity();
    const tToken = generateToken();
    const aTs = Date.now();
    res = await fetch(`${BASE}/space-node/announce`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: tToken, public_key: tIdentity.publicKeyJwk, label: 'Verkehr',
        signature: await signWithDaemonKey(tIdentity.privateKey, `announce|${tToken}|${aTs}`), timestamp: aTs,
      }),
    });
    assertEq(res.status, 200, '3400fh: traffic announce status');
    const cTs = Date.now();
    res = await fetch(`${BASE}/space-node/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': FOUNDER },
      body: JSON.stringify({
        token: tToken, space_id: SPACE_ID, scoped_rooms: [], label: 'Verkehr', claimed_by: FOUNDER,
        signature: await signWithDaemonKey(founderIdentity.privateKey, `claim|${tToken}|${SPACE_ID}|${FOUNDER}|${cTs}`),
        timestamp: cTs, propose: true,
      }),
    });
    assertEq(res.status, 200, '3400fh: traffic claim status');
    res = await confirmNodeClaim(BASE, { token: tToken, spaceId: SPACE_ID, nodePrivateKey: tIdentity.privateKey, kind: 'traffic' });
    assertEq(res.status, 200, '3400fh: traffic confirm status');
    const tNode = (await res.json()).node;
    assertEq(tNode.kind, 'traffic', '3400fh: confirm answers kind traffic');
    res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
    const listed = (await res.json()).nodes.find((n) => n.id === tNode.id);
    assertEq(listed?.kind, 'traffic', '3400fh: list shows traffic before node_auth');
  }

  console.log('OK — space-node.smoke 248b (46 Checks)');
}

let failed = false;
try {
  await run();
} catch (err) {
  failed = true;
  console.error('FAIL:', err.message);
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  child.kill('SIGTERM');
  process.exit(failed ? 1 : 0);
}
