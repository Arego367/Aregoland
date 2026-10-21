// Smoke-Test für Aufgabe 182l (Weg C, Teil 2) — Kanal-Lese-Gate für
// weiterleitende Geräte (Knoten/Helfer). Audit 6.4 (Kanal-Rollen-Matrix):
// Teil 1 (182k) gated den WS-Join echter Mitglieder; ein Weiterleit-Gerät
// klinkt sich aber nicht in die Kanal-Leitung ein, sondern bekommt haus-/
// scope-weite Kopien des Raum-Verkehrs. Damit ein beschränkter Kanal (z.B.
// Moderatoren-Board) NICHT auf dem Gerät eines Gasts landet (keine Rolle →
// keine Daten, weniger Verkehr), gated der Server die Weiterleitung an
// Knoten/Helfer gegen die Lese-Allowlist des Kanals — gebunden an die
// OWNER-Identität des Geräts (Helfer: device_id, Knoten: claimed_by).
//
// Geprüft:
//  * Helfer live: berechtigter Owner bekommt beschränkten Kanal, Gast NICHT.
//  * Helfer live: offener Kanal (keine ACL) geht an alle (fail-open).
//  * (379a: Replay-on-Sub-Gate entfällt — der Server puffert keinen Raum-Verkehr
//     mehr, also gibt es beim Helfer-Sub nichts nachzureichen.)
//  * Knoten live: berechtigter Claimer bekommt, Gast-Claimer NICHT.
//  * Knoten live: offener Kanal geht an beide (fail-open).
//
// Lauf: `node signaling-server/space-channel-acl-forwarding.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-channel-acl-forwarding-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 1130a: Der Gründer VOR dem Server-Start — ein Haus gründet nur, wer FSK 18
// hat, und die Hand-Freischalt-Liste liest der Server beim Hochfahren ein.
// (`generateIdentity` steht weiter unten, ist aber eine Funktions-Deklaration
// und damit hier schon benutzbar.)
const founder = await generateIdentity();   // Gründer + lese-berechtigt
// 2945o: every anchored house is gated by its level ({18}) — the house's
// devices need a level from the manual list, read at start, so they are
// created here instead of in the run below.
const readerH = await generateIdentity();   // Helfer-Owner, lese-berechtigt
const guestH = await generateIdentity();    // Helfer-Owner, NICHT berechtigt
const guestNodeClaimer = await generateIdentity(); // Knoten-Setzer: Admin (3510s), aber NICHT lese-berechtigt für ch-mod
const openSenderId = await generateIdentity();
const openSender2Id = await generateIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(
      [founder, readerH, guestH, guestNodeClaimer, openSenderId, openSender2Id].map((x) => [x.deviceId, 18]),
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
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function sign(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

// MUSS bit-identisch zu canonicalAclsHash (server.js) sein.
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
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

async function authUser(deviceId, identity) {
  const ws = await openWs();
  // 2955bs: the proof is bound to THIS line (auth_v 3, nonce from the server)
  // instead of the refused `<id>auth<ts>` signature.
  const proof = await lineProof(ws, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
  await collectMessages(ws, 150);
  return ws;
}
async function helperSub(ws, identity, deviceId, spaceId) {
  const ts = Date.now();
  const sig = await sign(identity.privateKey, `helper-sub|${spaceId}|${deviceId}|${ts}`);
  ws.send(JSON.stringify({ type: 'helper_sub', space_id: spaceId, timestamp: ts, signature: sig }));
}
async function joinRoom(ws, roomId) {
  ws.send(JSON.stringify({ type: 'join', roomId }));
  await sleep(60);
}
async function initSubscription(spaceId, founder) {
  const ts = Date.now();
  const canonical = `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`;
  const signature = await sign(founder.privateKey, canonical);
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
  });
  assertEq(res.status, 200, 'subscription init');
}
async function publishAcl(spaceId, founder, acls, version) {
  const ts = Date.now();
  const aclsHash = await canonicalAclsHashHex(acls);
  const canonical = `space-channel-acl|${spaceId}|${founder.deviceId}|${version}|${aclsHash}|${ts}`;
  const signature = await sign(founder.privateKey, canonical);
  const res = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      space_id: spaceId, gruender_id: founder.deviceId, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
  assertEq(res.status, 200, 'publish acl');
}
// Knoten anlegen (announce + claim durch `claimer`) + node_auth.
async function pairNode({ spaceId, claimerId, claimerIdentity, label = 'haus-weit' }) {
  const identity = await generateIdentity();
  const token = generateToken();
  const announceTs = Date.now();
  const announceSig = await sign(identity.privateKey, `announce|${token}|${announceTs}`);
  let res = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, public_key: identity.publicKeyJwk, label, signature: announceSig, timestamp: announceTs }),
  });
  assertEq(res.status, 200, 'node announce');
  const claimTs = Date.now();
  const claimSig = await sign(claimerIdentity.privateKey, `claim|${token}|${spaceId}|${claimerId}|${claimTs}`);
  res = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': claimerId },
    body: JSON.stringify({ token, space_id: spaceId, scoped_rooms: [], label, claimed_by: claimerId, signature: claimSig, timestamp: claimTs }),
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

let passed = 0;

async function run() {
  await waitForReady();

  const SPACE = gebundeneHausKennung(founder.deviceId, 'sp-182l');
  const MOD_ROOM = `space-chat:${SPACE}:ch-mod`;     // beschränkt
  const OPEN_ROOM = `space-chat:${SPACE}:ch-open`;    // offen (keine ACL)

  // 1670: Wer in den OFFENEN Kanal sendet, muss zum Haus gehören — ein
  // Wildfremder kommt seit dort gar nicht mehr hinein. Beide Sender sind darum
  // Mitglieder (in `__call__`), ohne Leserecht für `ch-mod`.

  // 374: Der Server prüft signierte HTTP-Anfragen gegen den live im WS-Login
  // bewiesenen Schlüssel (kein Schlüssel-Vorrat mehr). Founder signiert
  // subscription-init + ACL-Publish + Knoten-Claim, guestNodeClaimer signiert
  // seinen Knoten-Claim — beide ZUERST online bringen (und WS offen halten),
  // sonst scheitern die folgenden HTTP-Aufrufe mit 401/403. Die offene
  // founderWs dient zugleich als Sender in den beschränkten Kanal.
  const founderWs = await authUser(founder.deviceId, founder);
  await authUser(guestNodeClaimer.deviceId, guestNodeClaimer);

  // Founder-Anker + Lese-Allowlist für ch-mod (ch-open bleibt ungelistet = offen).
  await initSubscription(SPACE, founder);
  // 1273 Schritt R: Die Anwesenheits-Liste (`__call__`) muss mit — der Server
  // nimmt einen Knoten nur von jemandem an, der dem Haus nachweislich angehört,
  // und genau diese Liste ist das Nächste an einer Mitglieder-Liste, das es gibt
  // (der Server führt bewusst keine, S2). `guestNodeClaimer` steht darin: er ist
  // ein MITGLIED des Hauses, das den beschränkten Kanal `ch-mod` nicht lesen
  // darf — genau der Fall, für den es das Gate hier gibt. Vorher war er ein
  // Wildfremder, und das entsprach keinem Weg, den die App je geht.
  await publishAcl(SPACE, founder, [
    { channel_id: 'ch-mod', reader_ids: [founder.deviceId, readerH.deviceId] },
    { channel_id: '__call__', reader_ids: [founder.deviceId, readerH.deviceId, guestH.deviceId, guestNodeClaimer.deviceId, openSenderId.deviceId, openSender2Id.deviceId] },
    // 2957 B2: `helper_sub` admits only founder devices and this list. Both
    // helpers stand on it, so the channel gate below is still what is measured.
    // 3510s: only founder and admins pair a node — the guest-claimer is an admin
    // (on the helper list) who still may not read `ch-mod`.
    { channel_id: '__helper__', reader_ids: [readerH.deviceId, guestH.deviceId, guestNodeClaimer.deviceId] },
  ], 1);

  // Founder postet in den beschränkten Kanal (182k-Join-Gate lässt ihn rein).
  await joinRoom(founderWs, MOD_ROOM);

  // ── Helfer-Gate live (noch kein Knoten online) ──────────────────────────────
  const readerHelperWs = await authUser(readerH.deviceId, readerH);
  const guestHelperWs = await authUser(guestH.deviceId, guestH);
  const readerHelperLog = attachRecorder(readerHelperWs);
  const guestHelperLog = attachRecorder(guestHelperWs);
  await helperSub(readerHelperWs, readerH, readerH.deviceId, SPACE);
  await helperSub(guestHelperWs, guestH, guestH.deviceId, SPACE);
  await sleep(120);

  readerHelperLog.length = 0; guestHelperLog.length = 0;
  founderWs.send(JSON.stringify({ _t: 'msg', id: 'm-mod-live', text: 'nur mod' }));
  await sleep(200);
  assertTrue(readerHelperLog.find((m) => m.id === 'm-mod-live'),
    'helper(reader) bekommt beschränkten Kanal');
  passed++;
  assertTrue(!guestHelperLog.find((m) => m.id === 'm-mod-live'),
    'helper(gast) bekommt beschränkten Kanal NICHT (Gate)');
  passed++;

  // Offener Kanal → fail-open: auch der Gast-Helfer bekommt ihn. Eigener Sender
  // mit eigener Identität (Mitglied, 1670), joint den offenen Kanal (keine
  // Kanal-Liste, nur die Zugehörigkeit).
  const openSender = await authUser(openSenderId.deviceId, openSenderId);
  await joinRoom(openSender, OPEN_ROOM);
  readerHelperLog.length = 0; guestHelperLog.length = 0;
  openSender.send(JSON.stringify({ _t: 'msg', id: 'm-open-live', text: 'fuer alle' }));
  await sleep(200);
  assertTrue(guestHelperLog.find((m) => m.id === 'm-open-live'),
    'helper(gast) bekommt offenen Kanal (fail-open)');
  passed++;
  assertTrue(readerHelperLog.find((m) => m.id === 'm-open-live'),
    'helper(reader) bekommt offenen Kanal');
  passed++;

  // 379a: Der frühere „Helfer-Gate beim Replay-on-Sub"-Abschnitt ist entfallen —
  // der Server puffert keinen Raum-Verkehr mehr, also gibt es beim Helfer-Sub
  // keinen Replay zu gaten. Das ACL-Gate beim Live-Fan-Out bleibt geprüft (oben:
  // m-open-live / m-mod-live) und beim Knoten-Fan-Out (unten).

  // Helfer abklemmen, damit der Knoten-Test (Knoten-Vorrang) sauber misst.
  readerHelperWs.close(); guestHelperWs.close();
  await sleep(150);

  // ── Knoten-Gate live ────────────────────────────────────────────────────────
  // Knoten vom Gast geclaimt → darf beschränkten Kanal NICHT bekommen;
  // Knoten vom Founder geclaimt → bekommt ihn.
  const guestNode = await pairNode({ spaceId: SPACE, claimerId: guestNodeClaimer.deviceId, claimerIdentity: guestNodeClaimer });
  const founderNode = await pairNode({ spaceId: SPACE, claimerId: founder.deviceId, claimerIdentity: founder });
  const guestNodeWs = await nodeAuth(guestNode.identity, guestNode.node);
  const founderNodeWs = await nodeAuth(founderNode.identity, founderNode.node);
  const guestNodeLog = attachRecorder(guestNodeWs);
  const founderNodeLog = attachRecorder(founderNodeWs);
  await sleep(100);

  guestNodeLog.length = 0; founderNodeLog.length = 0;
  founderWs.send(JSON.stringify({ _t: 'msg', id: 'm-mod-node', text: 'mod an knoten' }));
  await sleep(200);
  assertTrue(founderNodeLog.find((m) => m.id === 'm-mod-node'),
    'knoten(founder-claim) bekommt beschränkten Kanal');
  passed++;
  assertTrue(!guestNodeLog.find((m) => m.id === 'm-mod-node'),
    'knoten(gast-claim) bekommt beschränkten Kanal NICHT (Gate)');
  passed++;

  // Offener Kanal → beide Knoten bekommen ihn (fail-open).
  const openSender2 = await authUser(openSender2Id.deviceId, openSender2Id);
  await joinRoom(openSender2, OPEN_ROOM);
  guestNodeLog.length = 0; founderNodeLog.length = 0;
  openSender2.send(JSON.stringify({ _t: 'msg', id: 'm-open-node', text: 'offen an knoten' }));
  await sleep(200);
  assertTrue(founderNodeLog.find((m) => m.id === 'm-open-node'),
    'knoten(founder-claim) bekommt offenen Kanal (fail-open)');
  passed++;
  assertTrue(guestNodeLog.find((m) => m.id === 'm-open-node'),
    'knoten(gast-claim) bekommt offenen Kanal (fail-open)');
  passed++;

  guestNodeWs.close(); founderNodeWs.close(); founderWs.close();
  openSender.close(); openSender2.close();

  console.log(`OK — space-channel-acl-forwarding.smoke 182l (${passed} Checks)`);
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
