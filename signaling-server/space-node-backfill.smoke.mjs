// 3510k — a node hands a member the house posts it holds (card 6.73).
//
//  * The node's copy of a channel frame names its room, also when the member
//    sent it untagged (the channel line's normal form).
//  * WS `node_backfill`: the node answers a member's catch-up with sealed posts
//    (`space-chat-backfill`) and a verdict (`space-chat-backfill-end`); the
//    server hands it ONLY to the named member's line in that very room, built
//    from checked fields. Nobody else in the room, a stranger, a member the
//    channel's readers leave out, a scoped node outside its scope, a node of
//    another house and a member line get nothing.
//
// Run: `node signaling-server/space-node-backfill.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { createHmac, randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('space-node-backfill.db');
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

const HAUS = gebundeneHausKennung(gruender.id, '3510k-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '3510k-anderes');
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
async function knotenLeitung(k) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r) => ws.once('open', r));
  const frames = [];
  ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch {} });
  const ts = Date.now();
  ws.send(JSON.stringify({ type: 'node_auth', node_id: k.node.id, timestamp: ts, signature: await sign(k.ident.priv, `node-auth|${k.node.id}|${ts}`) }));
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

/** A proven line joins the channel room — the app's form of a channel line. */
async function kanalBeitreten(L, room) {
  L.ws.send(JSON.stringify({ type: 'join', roomId: room }));
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && !L.frames.some((f) => f.type === 'joined' && (f.room === undefined || f.room === room))) await pause(30);
  return L;
}
const backfills = (frames) => frames.filter((f) => f.type === 'space-chat-backfill');
const ends = (frames) => frames.filter((f) => f.type === 'space-chat-backfill-end');
const posts = (frames) => frames.filter((f) => f.type === 'space-chat-msg');

try {
  const G = await mitgliedLeitung(gruender);
  const M = await mitgliedLeitung(mitglied);
  const F = await mitgliedLeitung(fremd);
  await ankerSetzen(HAUS);
  await ankerSetzen(ANDERES);
  await listePublizieren(HAUS, [gruender.id, mitglied.id]);
  await listePublizieren(ANDERES, [gruender.id]);
  const RAUM = `space-chat:${HAUS}:kanal-1`;

  const K = await knotenKoppeln({ spaceId: HAUS, label: 'Haus-Knoten' });
  const S = await knotenKoppeln({ spaceId: HAUS, label: 'Nur kanal-2', scoped: ['kanal-2'] });
  const A = await knotenKoppeln({ spaceId: ANDERES, label: 'Anderes Haus' });
  const KL = await knotenLeitung(K);
  const SL = await knotenLeitung(S);
  const AL = await knotenLeitung(A);

  await kanalBeitreten(G, RAUM);
  await kanalBeitreten(M, RAUM);
  aufbau(G.frames.some((f) => f.type === 'joined') && M.frames.some((f) => f.type === 'joined'), 'both members sit in the channel room');

  console.log('\n── the node copy names its room ──');
  const post = { id: 'post-1', timestamp: '2026-10-21T10:00:00.000Z', channelId: 'kanal-1', authorId: gruender.id, enc: { iv: 'aXY=', ct: 'c2VhbGVk' } };
  G.ws.send(JSON.stringify({ type: 'space-chat-msg', msg: post }));
  await pause();
  const kopie = posts(KL.frames);
  expect(kopie.length === 1 && kopie[0].room === RAUM && JSON.stringify(kopie[0].msg) === JSON.stringify(post),
    'the house-wide node gets the untagged post with room = its channel room, the post untouched');
  expect(posts(M.frames).length === 1 && posts(M.frames)[0].room === undefined, 'the member in the room gets it as before (no tag added for it)');
  expect(posts(SL.frames).length === 0, 'a node scoped to another channel gets no copy');
  expect(posts(AL.frames).length === 0, 'a node of another house gets no copy');

  console.log('\n── node → the asking member ──');
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, messages: [post] }));
  await pause();
  let got = backfills(M.frames);
  expect(got.length === 1 && got[0].channelId === 'kanal-1' && got[0].targetId === mitglied.id && got[0].room === RAUM
    && JSON.stringify(got[0].messages) === JSON.stringify([post]),
    'the member gets space-chat-backfill with its channel, its own id as target and the post untouched');
  expect(backfills(G.frames).length === 0, 'nobody else in the room gets it');
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, end: true, more: true, extra: 'x' }));
  await pause();
  got = ends(M.frames);
  expect(got.length === 1 && got[0].more === true && got[0].channelId === 'kanal-1' && got[0].extra === undefined,
    'the verdict arrives as space-chat-backfill-end, built by the server (nothing extra of the node\'s)');
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, end: true, more: 'ja' }));
  await pause();
  expect(ends(M.frames)[1]?.more === false, 'a more that is not true goes out as false');

  console.log('\n── who gets nothing ──');
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: fremd.id, messages: [post] }));
  await pause();
  expect(backfills(F.frames).length === 0, 'a stranger not in the room gets nothing');
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, messages: Array.from({ length: 51 }, () => post) }));
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, messages: ['kein-objekt'] }));
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: `space-meta:${HAUS}`, targetId: mitglied.id, messages: [post] }));
  await pause();
  expect(backfills(M.frames).length === 1, 'more than 50 posts, a post that is no object, a room that is no channel → nothing');
  SL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, messages: [post] }));
  AL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, messages: [post] }));
  await pause();
  expect(backfills(M.frames).length === 1, 'a node scoped to another channel and a node of another house → nothing');
  G.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, messages: [post] }));
  await pause();
  expect(backfills(M.frames).length === 1 && !M.frames.some((f) => f.type === 'node_backfill'),
    'a member line cannot use the node frame, and it is not relayed either');

  console.log('\n── the channel narrowed to the founder ──');
  {
    const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, mitglied.id] }, { channel_id: 'kanal-1', reader_ids: [gruender.id] }];
    const version = Date.now() + 1;
    const ts = Date.now();
    const r = await fetch(`${BASE}/space-channel-acl`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({
        space_id: HAUS, gruender_id: gruender.id, version, timestamp: ts, acls,
        signature: await sign(gruender.priv, `space-channel-acl|${HAUS}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
        gruender_public_key_jwk: gruender.jwk,
      }),
    });
    aufbau(r.status === 200, 'kanal-1 readable by the founder only');
  }
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: mitglied.id, messages: [post] }));
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: gruender.id, messages: [post] }));
  await pause();
  expect(backfills(M.frames).length === 1, 'a member the channel no longer lets read gets nothing, though its line still sits in the room');
  expect(backfills(G.frames).length === 1, 'the founder, still a reader, gets it (the node set up by him may hold the channel)');

  console.log('\n── revoked ──');
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-node/${K.node.id}`, {
    method: 'DELETE', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({ revoked_by: gruender.id, timestamp: ts, signature: await sign(gruender.priv, `revoke|${K.node.id}|${gruender.id}|${ts}`) }),
  });
  aufbau(r.status === 200, 'node revoked');
  KL.ws.send(JSON.stringify({ type: 'node_backfill', room: RAUM, targetId: gruender.id, messages: [post] }));
  await pause();
  expect(backfills(G.frames).length === 1, 'a revoked node with its line still open hands nothing back');
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of offen) { try { ws.close(); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
