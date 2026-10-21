// 2957 B1 + B2 — node list auth in headers; helper registration bound to the
// founder and the founder-published helper list.
//
// B1 GET /space-nodes:
//   1. signature + timestamp as headers (x-aregoland-signature /
//      x-aregoland-timestamp) → 200;
//   2. 2957g: the old query form is refused now → 401 signature_required;
//   3. neither → 401 signature_required; a bad header signature → 401
//      invalid_signature; a stale header timestamp → 401 timestamp_skew;
//   4. the header wins over a (bad) query value.
// B2 helper_sub:
//   5. a member on the member list (`__call__`) but not on the helper list
//      (`__helper__`) → helper_sub_error not_space_helper;
//   6. a stranger and an unknown house → the same not_space_helper;
//   7. the founder device → helper_sub_ok without any helper list;
//   8. a device on the helper list → helper_sub_ok and receives the copies;
//   9. taken off the list (demoted admin), its open helper connection gets no
//      further copies.
//
// Run: node signaling-server/space-helper-gate.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { verankereHaus, gebundeneHausKennung, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-helper-gate-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1273 Schritt R: Der Server nimmt einen Knoten nur noch vom GRÜNDER des Hauses
// an. Der Gründer muss also VOR dem Start feststehen — seine Stufe kommt per
// Hand-Freischaltung, sonst scheitert schon der Anker-Weg am Alters-Riegel.
const founderIdentity = await generateIdentity();
// 2945o: every anchored house is gated by its level ({18}) — the house's
// devices need a level from the manual list, read at start, so they are
// created here instead of in run().
const helperIdentity = await generateIdentity();
const senderIdentity = await generateIdentity();
const callerIdentity = await generateIdentity();
const caller2Identity = await generateIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(
      [founderIdentity, helperIdentity, senderIdentity, callerIdentity, caller2Identity]
        .map((x) => [x.deviceId, 18]),
    )),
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
    try { const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (res.ok) return; } catch {}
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
// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet (Voraussetzung für die
// verifyEcdsaSignature-Prüfung von helper_sub / claim).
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
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function sign(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data)
  );
  return Buffer.from(sig).toString('base64');
}

function openWs() {
  return new Promise((r, j) => {
    const ws = new WebSocket(WS_URL);
    ws.once('open', () => r(ws));
    ws.once('error', j);
  });
}
function collectMessages(ws, durationMs = 200) {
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
function waitFor(ws, predicate, timeoutMs = 600) {
  return new Promise((resolve) => {
    const on = (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (predicate(m)) { ws.off('message', on); resolve(m); }
    };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(null); }, timeoutMs);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Aufgabe 288: WS-Auth setzt den Verzeichnis-Schlüssel nur mit Eigentümer-
// Nachweis (2955bs: zeilengebundener Beweis auth_v 3, nicht mehr `<id>auth<ts>`). Für fingerabdruck-gleiche IDs landet
// der Schlüssel im user_directory; reine Routing-IDs authentifizieren trotzdem.
async function authUser(deviceId, identity) {
  const ws = await openWs();
  // 2955bs: the proof is bound to THIS line (auth_v 3, nonce from the server)
  // instead of the refused `<id>auth<ts>` signature.
  const proof = await lineProof(ws, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
  await collectMessages(ws, 150);
  return ws;
}
async function helperSub(ws, identity, deviceId, spaceId, { skewMs = 0, badSig = false } = {}) {
  const ts = Date.now() + skewMs;
  let sig = await sign(identity.privateKey, `helper-sub|${spaceId}|${deviceId}|${ts}`);
  if (badSig) sig = await sign(identity.privateKey, `helper-sub|${spaceId}|${deviceId}|${ts + 1}`);
  ws.send(JSON.stringify({ type: 'helper_sub', space_id: spaceId, timestamp: ts, signature: sig }));
}
async function joinRoom(ws, roomId) {
  ws.send(JSON.stringify({ type: 'join', roomId }));
  await sleep(60);
}

// Knoten anlegen (announce + claim) + node_auth — Vorlage aus
// space-call-routing.smoke.mjs.
async function pairNode({ spaceId, founder, founderIdentity }) {
  const identity = await generateIdentity();
  const token = generateToken();
  const announceTs = Date.now();
  const announceSig = await sign(identity.privateKey, `announce|${token}|${announceTs}`);
  let res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, public_key: identity.publicKeyJwk, label: 'haus-weit', signature: announceSig, timestamp: announceTs }),
  });
  assertEq(res.status, 200, 'node announce');
  const claimTs = Date.now();
  const claimSig = await sign(founderIdentity.privateKey, `claim|${token}|${spaceId}|${founder}|${claimTs}`);
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': founder },
    body: JSON.stringify({ token, space_id: spaceId, scoped_rooms: [], label: 'haus-weit', claimed_by: founder, signature: claimSig, timestamp: claimTs }),
  });
  assertEq(res.status, 200, 'node claim');
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: identity.privateKey })).json();
  return { identity, node };
}
async function nodeAuth(identity, node) {
  const ws = await openWs();
  const ts = Date.now();
  const sig = await sign(identity.privateKey, `node-auth|${node.id}|${ts}`);
  ws.send(JSON.stringify({ type: 'node_auth', node_id: node.id, timestamp: ts, signature: sig }));
  const initial = await collectMessages(ws, 300);
  if (!initial.find((m) => m.type === 'node_auth_ok')) throw new Error('node_auth_ok missing');
  return ws;
}


async function getNodes(spaceId, identity, { headerSig = true, querySig = false, badHeader = false, badQuery = false, skewMs = 0, none = false } = {}) {
  const ts = Date.now() + skewMs;
  const good = await sign(identity.privateKey, `list-nodes|${spaceId}|${identity.deviceId}|${ts}`);
  const bad = await sign(identity.privateKey, `list-nodes|${spaceId}|${identity.deviceId}|${ts + 1}`);
  const url = new URL(`${BASE}/space-nodes`);
  url.searchParams.set('space_id', spaceId);
  const headers = { 'x-aregoland-id': identity.deviceId };
  if (!none && headerSig) {
    headers['x-aregoland-signature'] = badHeader ? bad : good;
    headers['x-aregoland-timestamp'] = String(ts);
  }
  if (!none && querySig) {
    url.searchParams.set('signature', badQuery ? bad : good);
    url.searchParams.set('timestamp', String(ts));
  }
  const res = await fetch(url, { headers });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function subAndWait(ws, identity, spaceId) {
  await helperSub(ws, identity, identity.deviceId, spaceId);
  return waitFor(ws, (m) => m.type?.startsWith('helper_sub') && m.space_id === spaceId, 1500);
}

let checks = 0;
function check(cond, label) { assertTrue(cond, label); checks++; console.log(`  ok: ${label}`); }

async function run() {
  await waitForReady();

  const founder = founderIdentity.deviceId;
  const SPACE = gebundeneHausKennung(founder, 'sp-helper-gate-2957');
  const UNKNOWN = gebundeneHausKennung(founder, 'sp-helper-gate-unknown');
  const CHAN = `space-chat:${SPACE}:ch-general`;
  const admin = helperIdentity;        // will stand on the helper list
  const member = senderIdentity;       // member, not on the helper list
  const stranger = callerIdentity;     // in no list at all
  const sender = caller2Identity;      // member who posts

  const founderWs = await authUser(founder, founderIdentity);
  await verankereHaus(BASE, SPACE, founder, founderIdentity);
  const members = [admin.deviceId, member.deviceId, sender.deviceId];
  await publiziereAnwesenheitsListe(BASE, SPACE, founder, founderIdentity, members,
    [{ channel_id: '__helper__', reader_ids: [admin.deviceId] }]);

  // ── B1 ──
  let r = await getNodes(SPACE, founderIdentity);
  check(r.status === 200 && Array.isArray(r.body?.nodes), 'B1 header signature → 200 with node list');
  r = await getNodes(SPACE, founderIdentity, { headerSig: false, querySig: true });
  check(r.status === 401 && r.body?.error === 'signature_required', 'B1 the query form is refused (2957g) → 401 signature_required');
  r = await getNodes(SPACE, founderIdentity, { none: true });
  check(r.status === 401 && r.body?.error === 'signature_required', 'B1 no signature → 401 signature_required');
  r = await getNodes(SPACE, founderIdentity, { badHeader: true });
  check(r.status === 401 && r.body?.error === 'invalid_signature', 'B1 bad header signature → 401 invalid_signature');
  r = await getNodes(SPACE, founderIdentity, { skewMs: -120_000 });
  check(r.status === 401 && r.body?.error === 'timestamp_skew', 'B1 stale header timestamp → 401 timestamp_skew');
  r = await getNodes(SPACE, founderIdentity, { headerSig: true, querySig: true, badQuery: true });
  check(r.status === 200, 'B1 header wins over a bad query value');
  r = await getNodes(SPACE, founderIdentity, { headerSig: true, querySig: true, badHeader: true });
  check(r.status === 401, 'B1 a bad header is not rescued by a good query value');

  // ── B2 ──
  const memberWs = await authUser(member.deviceId, member);
  let res = await subAndWait(memberWs, member, SPACE);
  check(res?.error === 'not_space_helper', 'B2 member not on the helper list → not_space_helper');

  const strangerWs = await authUser(stranger.deviceId, stranger);
  res = await subAndWait(strangerWs, stranger, SPACE);
  check(res?.error === 'not_space_helper', 'B2 stranger → not_space_helper');
  res = await subAndWait(strangerWs, stranger, UNKNOWN);
  check(res?.error === 'not_space_helper', 'B2 unknown house → the same not_space_helper (no existence oracle)');

  res = await subAndWait(founderWs, founderIdentity, SPACE);
  check(res?.type === 'helper_sub_ok', 'B2 founder device → helper_sub_ok');
  // The founder needs no list: a house of theirs without any `__helper__` row.
  const SPACE2 = gebundeneHausKennung(founder, 'sp-helper-gate-nolist');
  await verankereHaus(BASE, SPACE2, founder, founderIdentity);
  res = await subAndWait(founderWs, founderIdentity, SPACE2);
  check(res?.type === 'helper_sub_ok', 'B2 founder device → helper_sub_ok without any helper list');
  helperUnsubAll(founderWs, [SPACE, SPACE2]);
  await sleep(100);

  const adminWs = await authUser(admin.deviceId, admin);
  const adminLog = attachRecorder(adminWs);
  res = await subAndWait(adminWs, admin, SPACE);
  check(res?.type === 'helper_sub_ok', 'B2 device on the helper list → helper_sub_ok');

  const senderWs = await authUser(sender.deviceId, sender);
  await joinRoom(senderWs, CHAN);
  const memberLog = attachRecorder(memberWs);
  adminLog.length = 0;
  senderWs.send(JSON.stringify({ _t: 'msg', id: 'gate-1', text: 'hallo' }));
  await sleep(200);
  check(!!adminLog.find((m) => m._t === 'msg' && m.id === 'gate-1'), 'B2 the listed helper receives the copy');
  check(!memberLog.find((m) => m._t === 'msg' && m.id === 'gate-1'), 'B2 the refused member receives no helper copy');

  // Demoted: the founder republishes without them. The helper connection stays
  // open, but delivery asks the helper right per frame.
  await publiziereAnwesenheitsListe(BASE, SPACE, founder, founderIdentity, members,
    [{ channel_id: '__helper__', reader_ids: [] }]);
  adminLog.length = 0;
  senderWs.send(JSON.stringify({ _t: 'msg', id: 'gate-2', text: 'nach dem Entzug' }));
  await sleep(200);
  check(!adminLog.find((m) => m._t === 'msg' && m.id === 'gate-2'), 'B2 a helper taken off the list gets no further copies');
  res = await subAndWait(adminWs, admin, SPACE);
  check(res?.error === 'not_space_helper', 'B2 … and cannot register again');

  for (const ws of [founderWs, memberWs, strangerWs, adminWs, senderWs]) ws.close();
  console.log(`OK — space-helper-gate.smoke 2957 (${checks} Checks)`);
}

function helperUnsubAll(ws, spaceIds) {
  for (const id of spaceIds) ws.send(JSON.stringify({ type: 'helper_unsub', space_id: id }));
}

try {
  await run();
  child.kill('SIGTERM');
  process.exit(0);
} catch (err) {
  console.error('FAIL:', err.message);
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
  child.kill('SIGTERM');
  process.exit(1);
}
