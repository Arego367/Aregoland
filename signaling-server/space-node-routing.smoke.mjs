// Smoke-Test für Aufgabe 1217 Sub d — Routing-Erweiterung für Knoten (Card 6.73).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch,
// pairing-claimt zwei Knoten — einen Haus-weiten und einen scoped — und prüft:
//
//  1. WS-Relay an `space-chat:<spaceId>:<channelId>` fan-outed an Haus-weiten Knoten.
//  2. Scoped Knoten bekommt Verkehr seines erlaubten Channels, NICHT fremder.
//  3. WS-Relay an `space-meta:<spaceId>` fan-outed an Haus-weiten Knoten.
//  4. POST /space-sync fan-outed an Haus-weiten Knoten, scoped nicht.
//  5. is_online im GET /space-nodes wechselt mit der WS-Verbindung.
//  6. 379a: Kein Server-Puffer mehr — pumpt der Sender Raum-Verkehr, während kein
//     Knoten/Helfer/Peer online ist, hält der Server NICHTS.
//  7. Folge davon: beim (Re)Connect eines Knotens gibt es KEINEN Replay; er
//     bekommt nur den danach live laufenden Verkehr.
//
// Lauf: `node signaling-server/space-node-routing.smoke.mjs`.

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
const TEST_DB = smokeDbPath('space-node-routing-smoke.db');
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
// 2945o: every anchored house is gated by its level ({18}) — the sender and
// the sync sender need a level from the manual list, read at start, so they
// are created here instead of further down.
const senderIdentity = await generateDaemonIdentity();
const syncIdentity = await generateDaemonIdentity();
const SENDER_ID = await deriveDeviceId(senderIdentity.publicKeyJwk);
const SYNC_SENDER_ID = await deriveDeviceId(syncIdentity.publicKeyJwk);

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env,
    DB_PATH: TEST_DB,
    PORT: TEST_PORT,
    NODE_ENV: 'test',
    S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [FOUNDER]: 18, [SENDER_ID]: 18, [SYNC_SENDER_ID]: 18 }),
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

// Audit 248b: GET /space-nodes ist signatur-gegatet (x-aregoland-id +
// `list-nodes|<space_id>|<device_id>|<ts>`).
async function listNodes(spaceId, identity, deviceId) {
  const ts = Date.now();
  const sig = await signWithDaemonKey(identity.privateKey, `list-nodes|${spaceId}|${deviceId}|${ts}`);
  const u = new URL(`${BASE}/space-nodes`);
  u.searchParams.set('space_id', spaceId);
  // 2957g: the proof travels in headers only (the query fallback is gone).
  return fetch(u.toString(), { headers: { 'x-aregoland-id': deviceId, 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts) } });
}

async function pairAndAuth({ scoped_rooms = [], label, spaceId, founder, founderIdentity }) {
  const identity = await generateDaemonIdentity();
  const token = generateToken();
  // 1220b: Daemon signiert announce, Founder signiert claim.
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
  // 374: Server zertifiziert nur die volle 96-Bit-ID (12 Byte, 2-Byte-Gruppen).
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

// 374: Bringt eine Identität per WS-Login ONLINE und hält die Verbindung offen.
// Der Server prüft signierte HTTP-Anfragen (claim/list) gegen den LIVE im
// WS-Login bewiesenen, nur im Arbeitsspeicher an die offene Verbindung
// gebundenen Schlüssel — der Socket muss bis zum Test-Ende offen bleiben.
const sockets = [];
async function registerUserPubkey(deviceId, identity) {
  sockets.push(await online(TEST_PORT, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }));
}

function openWs() { return new Promise((r, j) => {
  const ws = new WebSocket(WS_URL);
  ws.once('open', () => r(ws));
  ws.once('error', j);
});}

// 240e: Signierter User-Auth-Handshake (authOwner) + Capture des Session-Tokens
// aus dem auth_ok — der Token weist die Identität bei HTTP-Aufrufen wie
// /space-sync aus, ohne pro Aufruf zu signieren.
async function signedUserAuthCapture(deviceId, identity) {
  const ws = await openWs();
  // 2955bs: the proof is bound to THIS line (auth_v 3, nonce from the server)
  // instead of the refused `<id>auth<ts>` signature.
  const proof = await lineProof(ws, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
  const initial = await collectMessages(ws, 300);
  const authOk = initial.find((m) => m.type === 'auth_ok');
  return { ws, sessionToken: authOk?.session_token ?? null };
}

function nextJsonMessage(ws, timeoutMs = 2000) {
  return new Promise((r, j) => {
    const timer = setTimeout(() => j(new Error('next message timeout')), timeoutMs);
    ws.once('message', (raw) => { clearTimeout(timer); try { r(JSON.parse(raw.toString())); } catch (e) { j(e); } });
  });
}

function collectMessages(ws, durationMs = 250) {
  return new Promise((resolve) => {
    const arr = [];
    const on = (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(arr); }, durationMs);
  });
}

async function nodeAuthAndCapture(identity, node) {
  const ws = await openWs();
  const ts = Date.now();
  const sig = await signWithDaemonKey(identity.privateKey, `node-auth|${node.id}|${ts}`);
  ws.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts, signature: sig }));
  // Sammle alle Nachrichten der ersten 400 ms — node_auth_ok + ggf. Replay-Pakete.
  const initial = await collectMessages(ws, 400);
  const authOk = initial.find(m => m.type === 'node_auth_ok');
  if (!authOk) throw new Error('node_auth_ok missing among initial messages: ' + JSON.stringify(initial));
  return { ws, initial };
}

async function run() {
  await waitForReady();

  const SPACE_ID = gebundeneHausKennung(FOUNDER, 'sp-routing-1217d');
  const CHANNEL_PUBLIC = 'ch-public-news';
  const CHANNEL_PRIVATE = 'ch-private-board';

  // — 1. Zwei Knoten: Haus-weit + scoped auf CHANNEL_PUBLIC —
  // 1220b: Founder-Identity registrieren, sodass der Server verifyEcdsaSignature
  // gegen einen bekannten Pubkey laufen lässt.
  await registerUserPubkey(FOUNDER, founderIdentity);
  // 1273 Schritt R: Haus verankern, bevor ein Knoten gebunden wird — ohne Anker
  // kennt der Server keinen Gründer und lehnt das Binden ab.
  await verankereHaus(BASE, SPACE_ID, FOUNDER, founderIdentity);
  const haus = await pairAndAuth({
    scoped_rooms: [], label: 'haus-weit-knoten',
    spaceId: SPACE_ID, founder: FOUNDER, founderIdentity,
  });
  const disney = await pairAndAuth({
    scoped_rooms: [CHANNEL_PUBLIC], label: 'disney-streamer-knoten',
    spaceId: SPACE_ID, founder: FOUNDER, founderIdentity,
  });

  // — 2. node_auth + Initial-Capture —
  const hausSess = await nodeAuthAndCapture(haus.identity, haus.node);
  const disneySess = await nodeAuthAndCapture(disney.identity, disney.node);

  // — 3. GET /space-nodes liefert is_online=true für beide —
  let res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
  assertEq(res.status, 200, 'space-nodes list');
  assertJsonContentType(res, 'space-nodes content-type');
  let listResp = await res.json();
  assertEq(listResp.nodes.length, 2, 'two active nodes');
  for (const n of listResp.nodes) {
    assertEq(n.is_online, true, `is_online true for ${n.label}`);
  }

  // — 4. Sender-User joint space-chat:<spaceId>:<CHANNEL_PUBLIC> und sendet —
  // 1273 Schritt A: Der Beitritt zu `space-chat:`/`space-meta:` verlangt eine
  // NACHGEWIESENE Sitzung. Bis hierher meldete sich der Sender unsigniert an
  // (`{type:'auth', deviceId:'aid-sender-routing'}`) — eine bloß behauptete
  // Kennung. Genau die weist der Server jetzt ab, und zwar aus dem Grund, den
  // dieser Test selbst braucht: an einer behaupteten Kennung setzen weder
  // Haus-Bann noch Kanal-Erlaubnisliste an. Am Gegenstand des Tests (Knoten-
  // Fan-Out) ändert das nichts — der Sender ist jetzt nur ein echter Absender.
  //
  // 1535: … und er muss jetzt auch ZUM HAUS GEHÖREN. `space-meta:` hängt nicht
  // mehr an der nachgewiesenen Sitzung, sondern an der Zugehörigkeit (Gründer
  // oder in der publizierten Anwesenheits-Liste). Ohne diese Zeile käme der
  // Sender in Schritt 7 nicht mehr in die Meta-Leitung, und der Knoten-Fan-Out
  // — der Gegenstand dieses Laufs — bekäme nichts zu tun. Der Fehlschlag sähe
  // dabei aus wie ein kaputtes Knoten-Routing, ist aber der Absender.
  const senderId = SENDER_ID;
  await publiziereAnwesenheitsListe(BASE, SPACE_ID, FOUNDER, founderIdentity, [senderId]);
  const { ws: sender } = await signedUserAuthCapture(senderId, senderIdentity);

  const PUBLIC_ROOM = `space-chat:${SPACE_ID}:${CHANNEL_PUBLIC}`;
  const PRIVATE_ROOM = `space-chat:${SPACE_ID}:${CHANNEL_PRIVATE}`;
  const META_ROOM = `space-meta:${SPACE_ID}`;

  sender.send(JSON.stringify({ type: 'join', roomId: PUBLIC_ROOM }));
  await collectMessages(sender, 200);

  // — 5. Relay-Payload, beide Knoten lauschen weiter —
  const publicChatMsgs = (() => {
    const buf = { haus: [], disney: [] };
    hausSess.ws.on('message', (raw) => { try { buf.haus.push(JSON.parse(raw.toString())); } catch {} });
    disneySess.ws.on('message', (raw) => { try { buf.disney.push(JSON.parse(raw.toString())); } catch {} });
    return buf;
  })();

  const publicChatPayload = JSON.stringify({ type: 'space_chat_msg', id: 'm-pub-1', text: 'hello world', roomId: PUBLIC_ROOM });
  sender.send(JSON.stringify({ type: 'join', roomId: PUBLIC_ROOM })); // sicherstellen
  await new Promise(r => setTimeout(r, 50));
  sender.send(publicChatPayload);
  await new Promise(r => setTimeout(r, 200));

  // Beide Knoten haben den Public-Chat bekommen
  assertTrue(publicChatMsgs.haus.some(m => m.id === 'm-pub-1'), 'haus-weit got public chat');
  assertTrue(publicChatMsgs.disney.some(m => m.id === 'm-pub-1'), 'disney got public chat');

  // — 6. Sender wechselt auf privaten Channel, sendet dort —
  sender.send(JSON.stringify({ type: 'join', roomId: PRIVATE_ROOM }));
  await new Promise(r => setTimeout(r, 50));
  // Reset bufs
  publicChatMsgs.haus.length = 0;
  publicChatMsgs.disney.length = 0;
  const privateChatPayload = JSON.stringify({ type: 'space_chat_msg', id: 'm-priv-1', text: 'secret', roomId: PRIVATE_ROOM });
  sender.send(privateChatPayload);
  await new Promise(r => setTimeout(r, 200));

  assertTrue(publicChatMsgs.haus.some(m => m.id === 'm-priv-1'), 'haus-weit got private chat too');
  assertTrue(!publicChatMsgs.disney.some(m => m.id === 'm-priv-1'),
    'disney did NOT get private chat (scoped to public only)');

  // — 7. space-meta:<spaceId>: Haus-weit bekommt, scoped nicht —
  sender.send(JSON.stringify({ type: 'join', roomId: META_ROOM }));
  await new Promise(r => setTimeout(r, 50));
  publicChatMsgs.haus.length = 0;
  publicChatMsgs.disney.length = 0;
  const metaPayload = JSON.stringify({ type: 'space_member_update', id: 'm-meta-1', roomId: META_ROOM });
  sender.send(metaPayload);
  await new Promise(r => setTimeout(r, 200));
  assertTrue(publicChatMsgs.haus.some(m => m.id === 'm-meta-1'), 'haus-weit got space-meta');
  // Disney scoped to CHANNEL_PUBLIC only — space-meta:<spaceId> ist nicht channelId-scoped:
  // scoped_rooms enthält CHANNEL_PUBLIC, nicht den meta-roomId, also kein Match.
  assertTrue(!publicChatMsgs.disney.some(m => m.id === 'm-meta-1'),
    'disney did NOT get space-meta (scoped, channelId mismatch)');

  // — 8. POST /space-sync fan-outed nur an Haus-weiten Knoten —
  publicChatMsgs.haus.length = 0;
  publicChatMsgs.disney.length = 0;
  // 2945o: the target must be allowed the house's traffic (level {18}) — the
  // server drops a sync to a target below it before any fan-out. The sender of
  // step 7 (FSK 18, member) is such a target.
  const targetUser = SENDER_ID;
  // 240e: /space-sync verlangt jetzt den Session-Token (fail-closed). Signierten
  // Absender anmelden, Token abholen, mitschicken. SYNC_SENDER ist nicht gebannt.
  const SYNC_SENDER = SYNC_SENDER_ID;
  const { ws: syncWs, sessionToken } = await signedUserAuthCapture(SYNC_SENDER, syncIdentity);
  assertTrue(!!sessionToken, 'space-sync sender got session_token');
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: targetUser, space_id: SPACE_ID, enc: { v: 1, sender_device_id: SYNC_SENDER, signal_message: 'ct' } }),
  });
  assertEq(res.status, 200, 'space-sync status');
  assertJsonContentType(res, 'space-sync content-type');
  // 240e: ohne Token muss /space-sync fail-closed mit 401 ablehnen.
  const resNoToken = await fetch(`${BASE}/space-sync`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_user_id: targetUser, space_id: SPACE_ID, enc: { v: 1, sender_device_id: SYNC_SENDER, signal_message: 'ct' } }),
  });
  assertEq(resNoToken.status, 401, 'space-sync without token rejected (fail-closed)');
  syncWs.close();
  await new Promise(r => setTimeout(r, 200));
  assertTrue(publicChatMsgs.haus.some(m => m.type === 'space_sync_enc' && m.space_id === SPACE_ID),
    'haus-weit got space_sync_enc');
  assertTrue(!publicChatMsgs.disney.some(m => m.type === 'space_sync_enc'),
    'disney did NOT get space_sync (scoped node skipped for full-sync)');

  // — 9. Knoten offline → is_online wechselt auf false —
  hausSess.ws.close();
  disneySess.ws.close();
  await new Promise(r => setTimeout(r, 200));
  res = await listNodes(SPACE_ID, founderIdentity, FOUNDER);
  listResp = await res.json();
  for (const n of listResp.nodes) {
    assertEq(n.is_online, false, `is_online false after disconnect for ${n.label}`);
  }

  // — 10. 379a: KEIN Server-Puffer. Kein Knoten online, Sender pumpt eine
  //       Nachricht in PUBLIC_ROOM, keine anderen Peers → wird verworfen.
  sender.send(JSON.stringify({ type: 'join', roomId: PUBLIC_ROOM }));
  await new Promise(r => setTimeout(r, 50));
  // Sender ist die einzige Sitzung im Raum → delivered=0 → kein Puffer (379a).
  const droppedPayload = JSON.stringify({ type: 'space_chat_msg', id: 'm-buf-1', text: 'while-no-node', roomId: PUBLIC_ROOM });
  sender.send(droppedPayload);
  await new Promise(r => setTimeout(r, 200));

  // — 11. Knoten kommt wieder online → node_auth_ok, aber KEIN Replay (379a) —
  const disneyRejoin = await nodeAuthAndCapture(disney.identity, disney.node);
  assertTrue(!disneyRejoin.initial.some(m => m.id === 'm-buf-1'),
    'disney scoped node bekommt KEINEN Replay (kein Server-Puffer, 379a)');
  // Haus-weiter Knoten ebenfalls nicht.
  const hausRejoin = await nodeAuthAndCapture(haus.identity, haus.node);
  assertTrue(!hausRejoin.initial.some(m => m.id === 'm-buf-1'),
    'haus-weit node bekommt KEINEN Replay (kein Server-Puffer, 379a)');

  // — 12. Live-Zustellung läuft nach Reconnect direkt weiter (kein Puffer): ein
  //       neuer Eintrag NACH dem Reconnect kommt genau einmal beim Knoten an.
  let liveCount = 0;
  hausRejoin.ws.on('message', (raw) => {
    try { const m = JSON.parse(raw.toString()); if (m.id === 'm-live-12') liveCount++; } catch {}
  });
  sender.send(JSON.stringify({ type: 'space_chat_msg', id: 'm-live-12', text: 'live', roomId: PUBLIC_ROOM }));
  await new Promise(r => setTimeout(r, 200));
  assertEq(liveCount, 1, 'live message delivered exactly once to haus node');

  disneyRejoin.ws.close();
  hausRejoin.ws.close();
  sender.close();

  console.log('OK — space-node-routing.smoke 1217d (12 Checks)');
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
