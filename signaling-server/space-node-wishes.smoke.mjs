// 2702x — the node's Wünsche relays and its rename (card 6.73 / 6.135).
//
//  * POST /space-node-send: a house member hands a sealed packet to ONE
//    house-wide, active node of his house; the node gets it with the
//    server-stamped sender and `from_founder`. A stranger is refused, a scoped
//    node and a node of another house get nothing, no token → 401.
//  * WS `node_wishes_send`: the node hands a sealed packet to ONE member
//    device of its house; the member gets it with node and house stamped. A
//    stranger, another house and a revoked node get nothing.
//  * POST /space-node-label: setter or founder renames; anyone else 403, a bad
//    signature 401, an empty name 400.
//
// Run: `node signaling-server/space-node-wishes.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { createHmac, randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('space-node-wishes.db');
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

const HAUS = gebundeneHausKennung(gruender.id, '2702x-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '2702x-anderes');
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
const nodeWishes = (frames) => frames.filter((f) => f.type === 'node_wishes');

async function anKnoten(von, body, token = von.token) {
  return fetch(`${BASE}/space-node-send`, {
    method: 'POST', headers: { ...JSON_H, ...(token ? { 'x-session-token': token } : {}) },
    body: JSON.stringify(body),
  });
}
async function umbenennen(who, nodeId, label, { sigText = null } = {}) {
  const ts = Date.now();
  const text = sigText ?? `relabel|${nodeId}|${label.trim().slice(0, 120)}|${who.id}|${ts}`;
  return fetch(`${BASE}/space-node-label`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': who.id },
    body: JSON.stringify({ node_id: nodeId, label, renamed_by: who.id, signature: await sign(who.priv, text), timestamp: ts }),
  });
}
async function liste(spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(spaceId)}`, {
    headers: {
      'x-aregoland-id': gruender.id,
      'x-aregoland-signature': await sign(gruender.priv, `list-nodes|${spaceId}|${gruender.id}|${ts}`),
      'x-aregoland-timestamp': String(ts),
    },
  });
  return (await r.json()).nodes ?? [];
}

try {
  const G = await mitgliedLeitung(gruender);
  const M = await mitgliedLeitung(mitglied);
  const F = await mitgliedLeitung(fremd);
  aufbau(!!G.token && !!M.token && !!F.token, 'session tokens');
  await ankerSetzen(HAUS);
  await ankerSetzen(ANDERES);
  await listePublizieren(HAUS, [gruender.id, mitglied.id]);
  await listePublizieren(ANDERES, [gruender.id]);

  const K = await knotenKoppeln({ spaceId: HAUS, label: 'KZ' });
  const S = await knotenKoppeln({ spaceId: HAUS, label: 'Nur ein Raum', scoped: ['raum-1'] });
  const A = await knotenKoppeln({ spaceId: ANDERES, label: 'Anderes Haus' });
  const KL = await knotenLeitung(K);
  const SL = await knotenLeitung(S);
  const AL = await knotenLeitung(A);

  console.log('\n── member → node ──');
  let r = await anKnoten(M, { node_id: K.node.id, space_id: HAUS, enc: 'c2VhbGVk' });
  await pause();
  expect(r.status === 200, 'a member sends to the house node → 200');
  let got = nodeWishes(KL.frames);
  expect(got.length === 1 && got[0].from === mitglied.id && got[0].from_founder === false && got[0].enc === 'c2VhbGVk' && got[0].space_id === HAUS,
    'the node gets it with the stamped sender, from_founder false, the body untouched');

  r = await anKnoten(G, { node_id: K.node.id, space_id: HAUS, enc: 'ZnJvbS1n' });
  await pause();
  got = nodeWishes(KL.frames);
  expect(r.status === 200 && got.length === 2 && got[1].from === gruender.id && got[1].from_founder === true, 'from the founder: from_founder true');

  r = await anKnoten(F, { node_id: K.node.id, space_id: HAUS, enc: 'eA==' });
  await pause();
  expect(r.status === 403 && (await r.json()).error === 'not_space_insider', 'a stranger → 403 not_space_insider');
  expect(nodeWishes(KL.frames).length === 2, '… and the node gets nothing');

  r = await anKnoten(M, { node_id: K.node.id, space_id: HAUS, enc: 'eA==' }, '');
  expect(r.status === 401, 'without a session token → 401');

  r = await anKnoten(M, { node_id: S.node.id, space_id: HAUS, enc: 'eA==' });
  await pause();
  expect(r.status === 200 && nodeWishes(SL.frames).length === 0, 'a scoped node gets nothing (same ok answer)');

  r = await anKnoten(G, { node_id: A.node.id, space_id: HAUS, enc: 'eA==' });
  await pause();
  expect(r.status === 200 && nodeWishes(AL.frames).length === 0, 'a node of another house gets nothing');

  r = await anKnoten(M, { node_id: K.node.id, space_id: HAUS });
  expect(r.status === 400, 'no enc → 400');

  console.log('\n── node → member ──');
  KL.ws.send(JSON.stringify({ type: 'node_wishes_send', target_user_id: mitglied.id, space_id: HAUS, enc: 'YW50d29ydA==' }));
  await pause();
  got = nodeWishes(M.frames);
  expect(got.length === 1 && got[0].node_id === K.node.id && got[0].space_id === HAUS && got[0].enc === 'YW50d29ydA==',
    'the member gets it with node and house stamped');
  const rawNw = M.raw.filter((t) => t.includes('"type":"node_wishes"'));
  expect(rawNw.length === 1 && attestiert(rawNw[0], M.key), '2702fh — … as the server\'s attested frame (the app\'s inbox gate takes it only so)');
  {
    // 2702fh — relayed into the member's inbox by anyone, it never arrives.
    const relay = new WebSocket(WS_URL);
    await new Promise((r) => relay.once('open', r));
    relay.send(JSON.stringify({ type: 'join', roomId: `inbox:${mitglied.id}` }));
    await pause(200);
    relay.send(JSON.stringify({ type: 'node_wishes', space_id: HAUS, node_id: K.node.id, enc: 'Zm9yZ2Vk' }));
    await pause();
    relay.close();
    expect(nodeWishes(M.frames).length === 1, '2702fh — a node_wishes relayed into the inbox reaches nobody (server-only type)');
  }

  KL.ws.send(JSON.stringify({ type: 'node_wishes_send', target_user_id: fremd.id, space_id: HAUS, enc: 'eA==' }));
  await pause();
  expect(nodeWishes(F.frames).length === 0, 'a stranger as target gets nothing');

  KL.ws.send(JSON.stringify({ type: 'node_wishes_send', target_user_id: gruender.id, space_id: ANDERES, enc: 'eA==' }));
  await pause();
  expect(nodeWishes(G.frames).length === 0, 'another house than the node\'s → nothing');

  SL.ws.send(JSON.stringify({ type: 'node_wishes_send', target_user_id: mitglied.id, space_id: HAUS, enc: 'eA==' }));
  await pause();
  expect(nodeWishes(M.frames).length === 1, 'a scoped node cannot send');

  M.ws.send(JSON.stringify({ type: 'node_wishes_send', target_user_id: gruender.id, space_id: HAUS, enc: 'eA==' }));
  await pause();
  expect(nodeWishes(G.frames).length === 0, 'a member line cannot use the node frame');

  console.log('\n── rename ──');
  r = await umbenennen(gruender, K.node.id, '  Aregoland KZ  ');
  expect(r.status === 200 && (await r.json()).label === 'Aregoland KZ', 'the founder renames → 200, trimmed');
  expect((await liste(HAUS)).find((n) => n.id === K.node.id)?.label === 'Aregoland KZ', 'the list shows the new name');
  r = await umbenennen(mitglied, K.node.id, 'Meins');
  expect(r.status === 403, 'neither setter nor founder → 403');
  r = await umbenennen(gruender, K.node.id, 'X', { sigText: 'falsch' });
  expect(r.status === 401, 'a wrong signature → 401');
  r = await umbenennen(gruender, K.node.id, '   ');
  expect(r.status === 400, 'an empty name → 400');

  console.log('\n── revoked ──');
  const ts = Date.now();
  r = await fetch(`${BASE}/space-node/${K.node.id}`, {
    method: 'DELETE', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({ revoked_by: gruender.id, timestamp: ts, signature: await sign(gruender.priv, `revoke|${K.node.id}|${gruender.id}|${ts}`) }),
  });
  aufbau(r.status === 200, 'node revoked');
  KL.ws.send(JSON.stringify({ type: 'node_wishes_send', target_user_id: mitglied.id, space_id: HAUS, enc: 'eA==' }));
  await anKnoten(M, { node_id: K.node.id, space_id: HAUS, enc: 'eA==' });
  await pause();
  expect(nodeWishes(M.frames).length === 1, 'a revoked node with its line still open sends nothing');
  expect(nodeWishes(KL.frames).length === 2, '… and gets nothing');
  r = await umbenennen(gruender, K.node.id, 'Neu');
  expect(r.status === 409, 'a revoked node cannot be renamed → 409');
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of offen) { try { ws.close(); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
