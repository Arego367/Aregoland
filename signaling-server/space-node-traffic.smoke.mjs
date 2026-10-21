// 3510aj — the traffic node (Aras 3510t): it only passes sealed traffic on
// (video to many) and holds nothing of the house (card 6.73).
//
//  * A node that names `kind: 'traffic'` at its login is one; the list names
//    each node's kind, an older row is 'main'.
//  * A house post reaches the main node, not the traffic node.
//  * Wünsche: a member's packet to the traffic node goes nowhere; the traffic
//    node cannot answer in the Wünsche either.
//  * Its SFU still counts: `space_call_joined` names the traffic node's SFU.
//
// Run: `node signaling-server/space-node-traffic.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { createHmac, randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('space-node-traffic.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}
function aufbau(cond, label) {
  expect(cond, `AUFBAU ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} failed (setup failed — stop)`); process.exit(1); }
}

const gruender = await makeIdentity();
const mitglied = await makeIdentity();
const fremd = await makeIdentity();
const alle = [gruender, mitglied, fremd];

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(Object.fromEntries(alle.map((x) => [x.id, 18])));

await import('./server.js');
{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('server not listening — stop'); process.exit(1); }
}

const HAUS = gebundeneHausKennung(gruender.id, '3510aj-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '3510aj-anderes');
const CALL_ACL_CHANNEL = '__call__';
const offen = [];

const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');

async function aclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function listePublizieren(spaceId, leserIds) {
  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: leserIds }];
  const version = Date.now();
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruender.id, version, timestamp: ts, acls,
      signature: await sign(gruender.priv,
        `space-channel-acl|${spaceId}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  aufbau(r.status === 200, `presence list ${spaceId.slice(0, 8)} published`);
}
async function ankerSetzen(spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-sub-init|${spaceId}|${gruender.id}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  aufbau(r.status === 200, `anchor ${spaceId.slice(0, 8)}`);
}
async function daemonIdentity() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', kp.publicKey);
  return { priv: kp.privateKey, jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
}
async function knotenKoppeln({ spaceId, label, scoped = [] }) {
  const ident = await daemonIdentity();
  const token = ('tok' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, 'x').slice(0, 40);
  const aTs = Date.now();
  let r = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ token, public_key: ident.jwk, label, signature: await sign(ident.priv, `announce|${token}|${aTs}`), timestamp: aTs }),
  });
  aufbau(r.status === 200, `announce ${label}`);
  const cTs = Date.now();
  r = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({
      token, space_id: spaceId, scoped_rooms: scoped, label, claimed_by: gruender.id,
      signature: await sign(gruender.priv, `claim|${token}|${spaceId}|${gruender.id}|${cTs}`), timestamp: cTs,
    }),
  });
  aufbau(r.status === 200, `claim ${label}`);
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: ident.priv })).json();
  return { ident, node };
}
/** A node line: authenticated, collecting every frame. */
async function knotenLeitung(k, extra = {}) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r) => ws.once('open', r));
  const frames = [];
  ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch {} });
  const ts = Date.now();
  ws.send(JSON.stringify({ type: 'node_auth', node_id: k.node.id, timestamp: ts, signature: await sign(k.ident.priv, `node-auth|${k.node.id}|${ts}`), ...extra }));
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && !frames.some((f) => f.type === 'node_auth_ok')) await new Promise((r) => setTimeout(r, 30));
  aufbau(frames.some((f) => f.type === 'node_auth_ok'), `node_auth ${k.node.label}`);
  offen.push(ws);
  return { ws, frames };
}
/**
 * A member line: online with a proven auth and its own frame key (the app's
 * 1859 form), with its session token, every frame and every raw text.
 */
async function mitgliedLeitung(who) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const key = randomBytes(32).toString('hex');
  const frames = [];
  const raw = [];
  ws.on('message', (m) => { raw.push(m.toString()); try { frames.push(JSON.parse(m.toString())); } catch {} });
  const proof = await lineProof(ws, who, 'auth', { frameKey: key });
  ws.send(JSON.stringify({ type: 'auth', ...proof, frame_key: key, watchIds: [], fsk_stufe: 18 }));
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !frames.some((f) => f.type === 'auth_ok')) await new Promise((r) => setTimeout(r, 30));
  const token = frames.find((f) => f.type === 'auth_ok')?.session_token ?? '';
  ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${who.id}` }));
  offen.push(ws);
  return { ws, frames, raw, token, key };
}
/** Does this raw frame carry the server's attestation under `keyHex` (1859, `server-frame-proof.js`)? */
function attestiert(raw, keyHex) {
  const m = /,"srv":"([0-9a-f]{64})"\}$/.exec(raw);
  if (!m) return false;
  const body = `${raw.slice(0, m.index)}}`;
  return createHmac('sha256', Buffer.from(keyHex, 'hex')).update(`aregoland-server-frame:v1\n${body}`).digest('hex') === m[1];
}
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));

async function kanalBeitreten(L, room) {
  L.ws.send(JSON.stringify({ type: 'join', roomId: room }));
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && !L.frames.some((f) => f.type === 'joined' && (f.room === undefined || f.room === room))) await pause(30);
  return L;
}
async function liste(spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(spaceId)}`, {
    headers: { 'x-aregoland-id': gruender.id, 'x-aregoland-signature': await sign(gruender.priv, `list-nodes|${spaceId}|${gruender.id}|${ts}`), 'x-aregoland-timestamp': String(ts) },
  });
  return (await r.json()).nodes ?? [];
}

try {
  const G = await mitgliedLeitung(gruender);
  const M = await mitgliedLeitung(mitglied);
  await ankerSetzen(HAUS);
  await listePublizieren(HAUS, [gruender.id, mitglied.id]);
  const RAUM = `space-chat:${HAUS}:kanal-1`;
  const H = await knotenKoppeln({ spaceId: HAUS, label: 'Haupt' });
  const V = await knotenKoppeln({ spaceId: HAUS, label: 'Verkehr' });
  const HL = await knotenLeitung(H);
  const VL = await knotenLeitung(V, { kind: 'traffic', sfu: { url: 'wss://sfu.example', threshold: 6 } });
  await kanalBeitreten(G, RAUM);
  await kanalBeitreten(M, RAUM);

  console.log('\n── the kind ──');
  const nodes = await liste(HAUS);
  expect(nodes.find((n) => n.id === H.node.id)?.kind === 'main' && nodes.find((n) => n.id === V.node.id)?.kind === 'traffic',
    'the list names the main node and the traffic node');

  console.log('\n── house copies ──');
  G.ws.send(JSON.stringify({ type: 'space-chat-msg', msg: { id: 'p1', timestamp: '2026-10-21T10:00:00.000Z', channelId: 'kanal-1', authorId: gruender.id, enc: { iv: 'aQ==', ct: 'Yw==' } } }));
  await pause();
  expect(HL.frames.some((f) => f.type === 'space-chat-msg'), 'the main node gets the house post');
  expect(!VL.frames.some((f) => f.type === 'space-chat-msg'), 'the traffic node does not');

  console.log('\n── Wünsche ──');
  const r = await fetch(`${BASE}/space-node-send`, {
    method: 'POST', headers: { ...JSON_H, 'x-session-token': M.token },
    body: JSON.stringify({ node_id: V.node.id, space_id: HAUS, enc: 'eA==' }),
  });
  await pause();
  expect(r.status === 200 && !VL.frames.some((f) => f.type === 'node_wishes'), 'a member\'s packet to the traffic node goes nowhere (same ok answer)');
  VL.ws.send(JSON.stringify({ type: 'node_wishes_send', target_user_id: mitglied.id, space_id: HAUS, enc: 'eA==' }));
  await pause();
  expect(!M.frames.some((f) => f.type === 'node_wishes'), 'the traffic node cannot answer in the Wünsche');

  console.log('\n── its SFU counts ──');
  const callLine = await mitgliedLeitung(mitglied);
  callLine.ws.send(JSON.stringify({ type: 'join', roomId: `space-call:${HAUS}` }));
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && !callLine.frames.some((f) => f.type === 'space_call_joined')) await pause(50);
  const joined = callLine.frames.find((f) => f.type === 'space_call_joined');
  expect(joined?.sfuAvailable === true && joined?.sfuUrl === 'wss://sfu.example', `a call names the traffic node's SFU (${joined ? JSON.stringify({ a: joined.sfuAvailable, u: joined.sfuUrl }) : 'no joined'})`);
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of offen) { try { ws.close(); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
