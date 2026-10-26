// Smoke-Test für Aufgabe 25 Sub a — LiveKit-Stub raus, Knoten-Fan-Out
// für space_call_*, 8er-Cap (Card 6.73).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft:
//
//  1. POST /node, GET /nodes, DELETE /node/:id liefern 404 (LiveKit-Stub raus).
//  2. Haus-weiter Knoten erhält `space_call_joined` und `space_call_participant_joined`
//     beim Beitritt zweier Nutzer.
//  3. Scoped Knoten (channel-spezifisch) erhält KEINEN space-call-Verkehr —
//     Calls sind pro Space, nicht pro Channel.
//  4. `space_call_sdp`, `space_call_ice` (nur versiegelt, 3887) werden direkt an Ziel ausgeliefert UND
//     als Kopie an den Haus-weiten Knoten.
//  5. `space_call_leave` löst Knoten-Kopie aus.
//  6. `mode` ist immer `mesh` — auch bei 5 Teilnehmern (kein SFU-Switch mehr).
//  7. Cap: ab 9. Beitritt → `space_call_error: call_full, cap: 8`.
//
// Lauf: `node signaling-server/space-call-routing.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { verankereHaus, gebundeneHausKennung, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-call-routing-smoke.db');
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

// 1660: Der Anruf-Beitritt haengt seitdem an der ZUGEHOERIGKEIT und ist
// fail-closed (Card 6.120) — ein frei getippter `aid-…`-Name kommt nicht mehr
// hinein, weil er sich nicht selbst zertifiziert (`auth_owner`, Fingerabdruck
// == ID) und in keiner Anwesenheits-Liste steht. Die Nutzer dieses Laufs sind
// darum echte Identitaeten und stehen VOR dem Server-Start fest: die
// Hand-Freischaltung der FSK-Stufe liest der Server beim Hochfahren einmal ein.
async function nutzerIdentitaet() {
  const ident = await generateDaemonIdentity();
  return { ...ident, id: await deriveDeviceId(ident.publicKeyJwk) };
}
const userAId = await nutzerIdentitaet();
const userBId = await nutzerIdentitaet();
const capIds = [];
for (let i = 0; i < 9; i++) capIds.push(await nutzerIdentitaet());
const ID_A = userAId.id;
const ID_B = userBId.id;

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(
      [[FOUNDER, 18], ...[userAId, userBId, ...capIds].map((x) => [x.id, 18])],
    )),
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
function assertTrue(cond, label) { if (!cond) throw new Error(`assertion failed: ${label}`); }

function generateToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}
async function generateDaemonIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
  };
}
async function signWithDaemonKey(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data)
  );
  return Buffer.from(sig).toString('base64');
}

async function pairAndAuth({ scoped_rooms = [], label, spaceId, founder, founderIdentity }) {
  const identity = await generateDaemonIdentity();
  const token = generateToken();
  const announceTs = Date.now();
  const announceSig = await signWithDaemonKey(identity.privateKey, `announce|${token}|${announceTs}`);
  let res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token, public_key: identity.publicKeyJwk, label,
      signature: announceSig, timestamp: announceTs,
    }),
  });
  assertEq(res.status, 200, `announce ${label}`);
  const claimTs = Date.now();
  const claimSig = await signWithDaemonKey(
    founderIdentity.privateKey,
    `claim|${token}|${spaceId}|${founder}|${claimTs}`,
  );
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-aregoland-id': founder },
    body: JSON.stringify({
      token, space_id: spaceId, scoped_rooms, label, claimed_by: founder,
      signature: claimSig, timestamp: claimTs,
    }),
  });
  assertEq(res.status, 200, `claim ${label}`);
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: identity.privateKey })).json();
  return { identity, node };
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
  // 374: Voll-Breite 96-Bit-ID (12 Bytes, 2-Byte-Gruppen) — Spiegel von
  // deriveDeviceIdFromJwk im Server; nur diese zertifiziert sich selbst.
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

// Aufgabe 288: WS-Auth setzt den Verzeichnis-Schlüssel nur mit Eigentümer-
// Nachweis. 2955bs: der Nachweis ist an die Leitung gebunden (auth_v 3).
async function registerUserPubkey(deviceId, identity) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r) => ws.once('open', r));
  const proof = await lineProof(ws, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
  await new Promise((r) => setTimeout(r, 200));
  ws.close();
  await new Promise((r) => setTimeout(r, 100));
}

function openWs() { return new Promise((r, j) => {
  const ws = new WebSocket(WS_URL);
  ws.once('open', () => r(ws));
  ws.once('error', j);
});}

function collectMessages(ws, durationMs = 250) {
  return new Promise((resolve) => {
    const arr = [];
    const on = (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(arr); }, durationMs);
  });
}

function attachRecorder(ws) {
  const arr = [];
  ws.on('message', (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} });
  return arr;
}

async function nodeAuth(identity, node) {
  const ws = await openWs();
  const ts = Date.now();
  const sig = await signWithDaemonKey(identity.privateKey, `node-auth|${node.id}|${ts}`);
  ws.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts, signature: sig }));
  const initial = await collectMessages(ws, 300);
  if (!initial.find(m => m.type === 'node_auth_ok')) {
    throw new Error('node_auth_ok missing: ' + JSON.stringify(initial));
  }
  return ws;
}

// 1660: signiert statt behauptet. Ohne `auth_owner` weist der Anruf-Beitritt mit
// `ownership_required` ab — und zwar fuer JEDE Haus-Kennung gleich, damit die
// Antwort nicht verraet, ob es das Haus gibt.
async function authUser(ident) {
  const ws = await openWs();
  // 2955bs: Nachweis an genau diese Leitung gebunden (auth_v 3).
  const proof = await lineProof(ws, { id: ident.id, jwk: ident.publicKeyJwk, priv: ident.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
  await collectMessages(ws, 150);
  return ws;
}

async function joinCall(ws, spaceId) {
  ws.send(JSON.stringify({ type: 'join', roomId: `space-call:${spaceId}` }));
  await new Promise(r => setTimeout(r, 80));
}

const sockets = [];

async function run() {
  await waitForReady();

  // — 1. LiveKit-Endpoints sind weg: POST /node, GET /nodes, DELETE /node/:id —
  let r = await fetch(`${BASE}/node`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"url":"x"}' });
  assertTrue(r.status === 404, `POST /node returns 404 (got ${r.status})`);
  r = await fetch(`${BASE}/nodes`);
  assertTrue(r.status === 404, `GET /nodes returns 404 (got ${r.status})`);
  r = await fetch(`${BASE}/node/abc123`, { method: 'DELETE' });
  assertTrue(r.status === 404, `DELETE /node/:id returns 404 (got ${r.status})`);

  const SPACE_ID = gebundeneHausKennung(FOUNDER, 'sp-call-routing-25a');
  const CHANNEL_X = 'ch-some-channel';

  // 1273 Schritt R: Haus verankern, bevor ein Knoten gebunden wird — ohne Anker
  // kennt der Server keinen Gründer und lehnt das Binden ab.
  // 374: Der Gründer signiert die HTTP-/space-node/claim-Anfrage. Der Server
  // prüft sie gegen den live im WS-Login bewiesenen Schlüssel — Gründer online
  // bringen und Socket bis Test-Ende offen halten (statt nur kurz registrieren).
  sockets.push(await online(TEST_PORT, { id: FOUNDER, jwk: founderIdentity.publicKeyJwk, priv: founderIdentity.privateKey }, { fsk: 18 }));
  await verankereHaus(BASE, SPACE_ID, FOUNDER, founderIdentity);
  // 1660: Anwesenheits-Liste — ohne sie kommt seit diesem Deckblatt niemand
  // ausser dem Gruender in den Anruf, und die Abweisung ist STILL.
  await publiziereAnwesenheitsListe(BASE, SPACE_ID, FOUNDER, founderIdentity, [ID_A, ID_B]);

  // Haus-weiter Knoten + scoped Knoten.
  const haus = await pairAndAuth({
    scoped_rooms: [], label: 'haus-weit',
    spaceId: SPACE_ID, founder: FOUNDER, founderIdentity,
  });
  const scoped = await pairAndAuth({
    scoped_rooms: [CHANNEL_X], label: 'scoped-channel',
    spaceId: SPACE_ID, founder: FOUNDER, founderIdentity,
  });

  const hausWs = await nodeAuth(haus.identity, haus.node);
  const scopedWs = await nodeAuth(scoped.identity, scoped.node);
  const hausLog = attachRecorder(hausWs);
  const scopedLog = attachRecorder(scopedWs);

  // — 2. User A joint Call → Knoten erhält space_call_joined + (kein Broadcast,
  //      ist ja allein im Call). Mode ist 'mesh'. —
  const userA = await authUser(userAId);
  const userALog = attachRecorder(userA);
  await joinCall(userA, SPACE_ID);
  await new Promise(r => setTimeout(r, 150));
  const joinedAtUser = userALog.find(m => m.type === 'space_call_joined');
  assertTrue(!!joinedAtUser, 'user A received space_call_joined');
  assertEq(joinedAtUser.mode, 'mesh', 'mode is mesh on join');
  const joinedAtHaus = hausLog.find(m => m.type === 'space_call_joined' && m.spaceId === SPACE_ID);
  assertTrue(!!joinedAtHaus, 'haus-weit node received space_call_joined copy');
  assertTrue(!scopedLog.find(m => m.type === 'space_call_joined'),
    'scoped node did NOT receive space_call_joined (calls are space-scope, not channel)');

  // — 3. User B joint → User A bekommt space_call_participant_joined,
  //      Knoten ebenfalls. —
  hausLog.length = 0;
  scopedLog.length = 0;
  userALog.length = 0;
  const userB = await authUser(userBId);
  const userBLog = attachRecorder(userB);
  await joinCall(userB, SPACE_ID);
  await new Promise(r => setTimeout(r, 150));
  const pjForA = userALog.find(m => m.type === 'space_call_participant_joined' && m.deviceId === ID_B);
  assertTrue(!!pjForA, 'user A received participant_joined for B');
  assertEq(pjForA.mode, 'mesh', 'participant_joined mode is mesh');
  const pjForHaus = hausLog.find(m => m.type === 'space_call_participant_joined' && m.deviceId === ID_B);
  assertTrue(!!pjForHaus, 'haus-weit node got participant_joined copy');
  assertTrue(!scopedLog.find(m => m.type === 'space_call_participant_joined'),
    'scoped node did NOT get participant_joined');

  // — 4. SDP/ICE: direkt an Ziel + Kopie an Knoten. —
  hausLog.length = 0;
  userBLog.length = 0;
  // 3887: only sealed bodies pass; a plain SDP/candidate (the device's
  // addresses) is never passed on — not alone, not beside a sealed one.
  const SEALED = { v: 1, iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAA' };
  const PLAIN_SDP = 'v=0\r\no=test 203.0.113.9';
  const PLAIN_ICE = 'candidate:1 1 udp 1 1.2.3.4 1234 typ host';
  userA.send(JSON.stringify({
    type: 'space_call_sdp', spaceId: SPACE_ID, targetId: ID_B,
    sealedSdp: SEALED, sdp: PLAIN_SDP, sdpType: 'offer',
  }));
  await new Promise(r => setTimeout(r, 150));
  const sdpAtB = userBLog.find(m => m.type === 'space_call_sdp' && m.fromId === ID_A);
  assertTrue(!!sdpAtB, 'user B got SDP direct relay');
  assertEq(JSON.stringify(sdpAtB?.sealedSdp), JSON.stringify(SEALED), 'the sealed SDP passes as sent');
  assertTrue(sdpAtB && !('sdp' in sdpAtB), '3887: no plain SDP is passed on beside the sealed one');
  const sdpAtHaus = hausLog.find(m => m.type === 'space_call_sdp' && m.spaceId === SPACE_ID);
  assertTrue(!!sdpAtHaus, 'haus-weit node got SDP copy');
  assertTrue(sdpAtHaus && !('sdp' in sdpAtHaus), '3887: the node copy carries no plain SDP either');

  hausLog.length = 0;
  userBLog.length = 0;
  userA.send(JSON.stringify({
    type: 'space_call_sdp', spaceId: SPACE_ID, targetId: ID_B,
    sdp: PLAIN_SDP, sdpType: 'answer',
  }));
  await new Promise(r => setTimeout(r, 150));
  assertTrue(!userBLog.some(m => m.type === 'space_call_sdp'), '3887: a plain SDP is dropped, not relayed');
  assertTrue(!hausLog.some(m => m.type === 'space_call_sdp'), '3887: nor copied to a node');

  hausLog.length = 0;
  userBLog.length = 0;
  userA.send(JSON.stringify({
    type: 'space_call_ice', spaceId: SPACE_ID, targetId: ID_B,
    sealedCandidate: SEALED, candidate: PLAIN_ICE,
  }));
  await new Promise(r => setTimeout(r, 150));
  const iceAtB = userBLog.find(m => m.type === 'space_call_ice' && m.fromId === ID_A);
  assertTrue(!!iceAtB, 'user B got ICE direct relay');
  assertTrue(iceAtB && !('candidate' in iceAtB), '3887: no plain candidate is passed on beside the sealed one');
  const iceAtHaus = hausLog.find(m => m.type === 'space_call_ice' && m.spaceId === SPACE_ID);
  assertTrue(!!iceAtHaus, 'haus-weit node got ICE copy');

  hausLog.length = 0;
  userBLog.length = 0;
  userA.send(JSON.stringify({
    type: 'space_call_ice', spaceId: SPACE_ID, targetId: ID_B,
    candidate: PLAIN_ICE,
  }));
  await new Promise(r => setTimeout(r, 150));
  assertTrue(!userBLog.some(m => m.type === 'space_call_ice'), '3887: a plain candidate is dropped, not relayed');
  assertTrue(!hausLog.some(m => m.type === 'space_call_ice'), '3887: nor copied to a node');

  // — 5. Leave: Knoten erhält participant_left-Kopie. —
  hausLog.length = 0;
  userBLog.length = 0;
  userA.send(JSON.stringify({ type: 'space_call_leave', spaceId: SPACE_ID }));
  await new Promise(r => setTimeout(r, 150));
  const leaveAtB = userBLog.find(m => m.type === 'space_call_participant_left' && m.deviceId === ID_A);
  assertTrue(!!leaveAtB, 'user B got participant_left for A');
  assertEq(leaveAtB.mode, 'mesh', 'participant_left mode is mesh');
  const leaveAtHaus = hausLog.find(m => m.type === 'space_call_participant_left' && m.deviceId === ID_A);
  assertTrue(!!leaveAtHaus, 'haus-weit node got participant_left copy');

  userA.close();
  userB.close();
  await new Promise(r => setTimeout(r, 100));

  // — 6. 8er-Cap: 8 Teilnehmer joinen, 9. bekommt call_full. —
  // 1660: eigenes, verankertes Haus mit Anwesenheits-Liste — der Cap-Riegel
  // sitzt HINTER dem Zugehoerigkeits-Riegel, sonst maesse dieser Abschnitt nur
  // noch den neuen und nicht mehr die 8er-Grenze.
  const CAP_SPACE = gebundeneHausKennung(FOUNDER, 'sp-call-cap-25a');
  await verankereHaus(BASE, CAP_SPACE, FOUNDER, founderIdentity);
  await publiziereAnwesenheitsListe(BASE, CAP_SPACE, FOUNDER, founderIdentity, capIds.map((x) => x.id));
  const capUsers = [];
  for (let i = 0; i < 8; i++) {
    const id = capIds[i].id;
    const ws = await authUser(capIds[i]);
    await joinCall(ws, CAP_SPACE);
    capUsers.push({ ws, id });
  }
  await new Promise(r => setTimeout(r, 200));
  const ninth = await authUser(capIds[8]);
  const ninthLog = attachRecorder(ninth);
  ninth.send(JSON.stringify({ type: 'join', roomId: `space-call:${CAP_SPACE}` }));
  await new Promise(r => setTimeout(r, 250));
  const capErr = ninthLog.find(m => m.type === 'space_call_error' && m.error === 'call_full');
  assertTrue(!!capErr, '9th joiner received space_call_error: call_full');
  assertEq(capErr.cap, 8, 'cap field is 8');

  // — 7. Mesh-mode-only: bei 5+ Teilnehmern keinen SFU-Switch und keinen
  //      space_call_sfu_switch-Frame. —
  for (const m of capUsers) {
    const wsLog = attachRecorder(m.ws);
    if (wsLog.find(x => x.type === 'space_call_sfu_switch')) {
      throw new Error(`unexpected space_call_sfu_switch in user ${m.id} log`);
    }
  }

  for (const { ws } of capUsers) ws.close();
  ninth.close();
  hausWs.close();
  scopedWs.close();

  console.log('OK — space-call-routing.smoke 25a (15 Checks)');
}

try {
  await run();
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  process.exit(0);
} catch (err) {
  console.error('FAIL:', err.message);
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  process.exit(1);
}
