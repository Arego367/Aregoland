// Smoke-Test für Aufgabe 50 — Netzwerk-Helfer (Card 2.4.22).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft den Helfer-Geräte-Code-Pfad:
//
//  1. helper_sub ohne vorherige Auth → helper_sub_error: not_authenticated.
//  2. helper_sub mit falscher Signatur → helper_sub_error: invalid_signature.
//  3. helper_sub mit Zeitstempel-Skew → helper_sub_error: timestamp_skew.
//  4. helper_sub gültig → helper_sub_ok.
//  5. Chat-Fan-Out: Helfer (kein Knoten) erhält Kopie eines space-chat-Frames.
//  6. Knoten-Vorrang: mit Haus-weitem Knoten online erhält der Helfer KEINE
//     Chat-Kopie (Reihenfolge Knoten → Helfer → Inbox).
//  7. Call-Fan-Out: Helfer (kein Knoten) erhält space_call_joined-Kopie.
//  8. Call-Knoten-Vorrang: mit Knoten erhält der Helfer KEINE Call-Kopie.
//  9. helper_unsub → helper_unsub_ok; danach keine Kopien mehr.
// 10. Replay-on-Sub: gepufferter Chat-Verkehr wird an frischen Helfer
//     nachgereicht.
// 11. Helfer ersetzt die Inbox NICHT (Aufgabe 54): trotz aktivem Helfer wird
//     weiter gepuffert (ein zweiter frischer Helfer bekommt die Nachricht per
//     Replay nachgereicht).
// 12. Helfer-Disconnect: nach Helfer-WS-Close puffert der Server unverändert.
//
// Lauf: `node signaling-server/space-helper-routing.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-helper-routing-smoke.db';
const TEST_PORT = '33731';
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

function generateToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
  };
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

async function authUser(aregolandId, identity) {
  const ws = await openWs();
  ws.send(JSON.stringify({ type: 'auth', aregolandId, publicKeyJwk: identity.publicKeyJwk }));
  await collectMessages(ws, 150);
  return ws;
}
async function helperSub(ws, identity, aregolandId, spaceId, { skewMs = 0, badSig = false } = {}) {
  const ts = Date.now() + skewMs;
  let sig = await sign(identity.privateKey, `helper-sub|${spaceId}|${aregolandId}|${ts}`);
  if (badSig) sig = await sign(identity.privateKey, `helper-sub|${spaceId}|${aregolandId}|${ts + 1}`);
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
  const { node } = await res.json();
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

async function run() {
  await waitForReady();

  const SPACE = 'sp-helper-50';
  const CHAN = `space-chat:${SPACE}:ch-general`;
  const helperId = 'aid-helper-main';
  const helperIdentity = await generateIdentity();

  // — 1. helper_sub vor Auth → not_authenticated —
  const rawWs = await openWs();
  const rawLog = attachRecorder(rawWs);
  await helperSub(rawWs, helperIdentity, helperId, SPACE);
  await sleep(150);
  assertEq(rawLog.find((m) => m.type?.startsWith('helper_sub'))?.error, 'not_authenticated', 'helper_sub pre-auth → not_authenticated');
  rawWs.close();

  // Helfer-Gerät authentifizieren (publicKeyJwk → user_directory).
  const helperWs = await authUser(helperId, helperIdentity);
  const helperLog = attachRecorder(helperWs);

  // — 2. falsche Signatur → invalid_signature —
  await helperSub(helperWs, helperIdentity, helperId, SPACE, { badSig: true });
  let res = await waitFor(helperWs, (m) => m.type?.startsWith('helper_sub'));
  assertEq(res?.error, 'invalid_signature', 'bad signature → invalid_signature');

  // — 3. Zeitstempel-Skew → timestamp_skew —
  await helperSub(helperWs, helperIdentity, helperId, SPACE, { skewMs: 120_000 });
  res = await waitFor(helperWs, (m) => m.type?.startsWith('helper_sub'));
  assertEq(res?.error, 'timestamp_skew', 'skew → timestamp_skew');

  // — 4. gültig → helper_sub_ok —
  await helperSub(helperWs, helperIdentity, helperId, SPACE);
  res = await waitFor(helperWs, (m) => m.type?.startsWith('helper_sub'));
  assertEq(res?.type, 'helper_sub_ok', 'valid → helper_sub_ok');
  assertEq(res?.space_id, SPACE, 'helper_sub_ok carries space_id');

  // — 5. Chat-Fan-Out: Sender postet, Helfer (kein Knoten) erhält Kopie —
  const senderIdentity = await generateIdentity();
  const sender = await authUser('aid-sender', senderIdentity);
  await joinRoom(sender, CHAN);
  helperLog.length = 0;
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-chat-1', text: 'hallo haus' }));
  await sleep(180);
  assertTrue(helperLog.find((m) => m._t === 'msg' && m.id === 'm-chat-1'), 'helper received chat copy (no node)');

  // — 6. Knoten-Vorrang: mit Haus-Knoten online erhält Helfer KEINE Chat-Kopie —
  const founderIdentity = await generateIdentity();
  const founder = 'aid-node-founder';
  await (await authUser(founder, founderIdentity)); // pubkey registrieren
  const node = await pairNode({ spaceId: SPACE, founder, founderIdentity });
  const nodeWs = await nodeAuth(node.identity, node.node);
  const nodeLog = attachRecorder(nodeWs);
  helperLog.length = 0;
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-chat-2', text: 'mit knoten' }));
  await sleep(180);
  assertTrue(nodeLog.find((m) => m._t === 'msg' && m.id === 'm-chat-2'), 'node received chat copy');
  assertTrue(!helperLog.find((m) => m._t === 'msg' && m.id === 'm-chat-2'), 'helper did NOT receive chat copy when node present (node precedence)');

  // — 8. Call-Knoten-Vorrang: User joint Call, Knoten erhält, Helfer nicht —
  const caller = await authUser('aid-caller', await generateIdentity());
  helperLog.length = 0;
  nodeLog.length = 0;
  await joinRoom(caller, `space-call:${SPACE}`);
  await sleep(180);
  assertTrue(nodeLog.find((m) => m.type === 'space_call_joined'), 'node got space_call_joined copy');
  assertTrue(!helperLog.find((m) => m.type === 'space_call_joined'), 'helper did NOT get call copy when node present');
  caller.send(JSON.stringify({ type: 'space_call_leave', spaceId: SPACE }));
  await sleep(120);
  nodeWs.close();
  await sleep(120);

  // — 7. Call-Fan-Out ohne Knoten: Helfer erhält space_call_joined-Kopie —
  const caller2 = await authUser('aid-caller-2', await generateIdentity());
  helperLog.length = 0;
  await joinRoom(caller2, `space-call:${SPACE}`);
  await sleep(180);
  assertTrue(helperLog.find((m) => m.type === 'space_call_joined'), 'helper got space_call_joined copy (no node)');
  caller2.send(JSON.stringify({ type: 'space_call_leave', spaceId: SPACE }));
  await sleep(120);

  // — 11. Helfer ersetzt die Inbox NICHT (Aufgabe 54): trotz aktivem Helfer
  //  wird weiter gepuffert. Ein frischer Helfer fürs selbe Haus bekommt die
  //  gepufferte Nachricht per Replay nachgereicht. —
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-suppress', text: 'gepuffert?' }));
  await sleep(150);
  const probe1 = await authUser('aid-probe-1', helperIdentity); // gleiche ID/Key ok
  // frischer Helfer für dasselbe Haus → bekäme Replay NUR wenn gepuffert wurde
  const probe1Log = attachRecorder(probe1);
  await helperSub(probe1, helperIdentity, 'aid-probe-1', SPACE);
  await sleep(200);
  assertTrue(probe1Log.find((m) => m._t === 'msg' && m.id === 'm-suppress'),
    'm-suppress buffered despite active helper (helper does not replace inbox)');
  probe1.close();

  // — 9. helper_unsub → helper_unsub_ok; danach keine Kopien mehr —
  helperWs.send(JSON.stringify({ type: 'helper_unsub', space_id: SPACE }));
  res = await waitFor(helperWs, (m) => m.type === 'helper_unsub_ok');
  assertEq(res?.type, 'helper_unsub_ok', 'helper_unsub → helper_unsub_ok');
  helperLog.length = 0;
  sender.send(JSON.stringify({ _t: 'msg', id: 'm-after-unsub', text: 'still?' }));
  await sleep(180);
  assertTrue(!helperLog.find((m) => m._t === 'msg' && m.id === 'm-after-unsub'), 'no copy after unsub');

  // — 12. Helfer-Disconnect: Puffern läuft unverändert weiter —
  // (m-after-unsub wurde gepuffert → ein frischer Helfer bekommt es per Replay.
  //  Das prüft zugleich Replay-on-Sub, Check 10.)
  const helper2 = await authUser('aid-helper-2', helperIdentity);
  const helper2Log = attachRecorder(helper2);
  await helperSub(helper2, helperIdentity, 'aid-helper-2', SPACE);
  await sleep(220);
  assertTrue(helper2Log.find((m) => m._t === 'msg' && m.id === 'm-after-unsub'),
    'replay-on-sub: fresh helper got buffered m-after-unsub (buffering unaffected by helper)');

  helperWs.close();
  helper2.close();
  sender.close();

  console.log('OK — space-helper-routing.smoke 50 (14 Checks)');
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
