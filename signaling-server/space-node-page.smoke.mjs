// 3400 — the house's public page and its reports between app, server and node,
// against the REAL server (card 0.1.104, 6.73).
//
//  * POST /space-node-send with `kind: 'site'`: only the FOUNDER's packet
//    reaches the house-wide node, stamped `node_site` (a member's is dropped
//    with the same ok answer); a scoped node gets nothing.
//  * WS `node_report_send`: the node hands a sealed page report to a device of
//    the FOUNDER only — stamped `node_report`, attested; a member, a stranger,
//    another house and a scoped node get nothing; relayed into an inbox it
//    reaches nobody (server-only type).
//  * Our age-rating floor through the server: set by the admin; the founder's
//    signed FSK status carries the statement and the raised levels; his own
//    setting below it is refused, above it taken; lifted, it is gone.
//  * /evidence/stamp and /evidence/check through the server, any origin.
//
// Run: `node signaling-server/space-node-page.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';
import { createHmac, randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('space-node-page.db');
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
process.env.AREGOLAND_ADMIN_TOKEN = 'admin-3400-smoke';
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

const HAUS = gebundeneHausKennung(gruender.id, '3400-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '3400-anderes');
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
const ofType = (type) => (frames) => frames.filter((f) => f.type === type);
const nodeSite = ofType('node_site');
const nodeReport = ofType('node_report');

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

async function fskStatus() {
  const ts = Date.now();
  const sig = await sign(gruender.priv, `fsk-status|${HAUS}|${gruender.id}|${ts}`);
  const r = await fetch(`${BASE}/fsk/status/${encodeURIComponent(HAUS)}?gruender_id=${encodeURIComponent(gruender.id)}`, {
    headers: { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(gruender.jwk) },
  });
  return { status: r.status, json: r.ok ? await r.json() : null };
}
async function fskSet(levels) {
  const ts = Date.now();
  return fetch(`${BASE}/fsk/space-set`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: HAUS, gruender_id: gruender.id, fsk_stufen: levels, timestamp: ts,
      signature: await sign(gruender.priv, `space-fsk-set|${HAUS}|${gruender.id}|${ts}|${JSON.stringify(levels)}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
}
const ADMIN_H = { ...JSON_H, Authorization: 'Bearer admin-3400-smoke' };

try {
  const G = await mitgliedLeitung(gruender);
  const M = await mitgliedLeitung(mitglied);
  const F = await mitgliedLeitung(fremd);
  aufbau(!!G.token && !!M.token && !!F.token, 'session tokens');
  await ankerSetzen(HAUS);
  await ankerSetzen(ANDERES);
  await listePublizieren(HAUS, [gruender.id, mitglied.id]);
  await listePublizieren(ANDERES, [gruender.id]);

  const K = await knotenKoppeln({ spaceId: HAUS, label: 'Seite' });
  const S = await knotenKoppeln({ spaceId: HAUS, label: 'Nur ein Raum', scoped: ['raum-1'] });
  const A = await knotenKoppeln({ spaceId: ANDERES, label: 'Anderes Haus' });
  const KL = await knotenLeitung(K);
  const SL = await knotenLeitung(S);
  const AL = await knotenLeitung(A);

  console.log('\n── founder → node: the page ──');
  let r = await anKnoten(G, { node_id: K.node.id, space_id: HAUS, enc: 'c2l0ZQ==', kind: 'site' });
  await pause();
  let got = nodeSite(KL.frames);
  expect(r.status === 200 && got.length === 1 && got[0].from_founder === true && got[0].from === gruender.id && got[0].enc === 'c2l0ZQ==',
    'the founder\'s page reaches the node as node_site, from_founder true');
  expect(KL.frames.filter((f) => f.type === 'node_wishes').length === 0, '… and not as a Wünsche packet');
  r = await anKnoten(M, { node_id: K.node.id, space_id: HAUS, enc: 'eA==', kind: 'site' });
  await pause();
  expect(r.status === 200 && nodeSite(KL.frames).length === 1, 'a member\'s „page" is dropped (same ok answer)');
  r = await anKnoten(G, { node_id: S.node.id, space_id: HAUS, enc: 'eA==', kind: 'site' });
  await pause();
  expect(nodeSite(SL.frames).length === 0, 'a scoped node gets no page');

  console.log('\n── node → founder: a page report ──');
  KL.ws.send(JSON.stringify({ type: 'node_report_send', target_user_id: gruender.id, space_id: HAUS, enc: 'cmVwb3J0' }));
  await pause();
  got = nodeReport(G.frames);
  expect(got.length === 1 && got[0].node_id === K.node.id && got[0].space_id === HAUS && got[0].enc === 'cmVwb3J0',
    'the founder gets it with node and house stamped');
  const rawNr = G.raw.filter((t) => t.includes('"type":"node_report"'));
  expect(rawNr.length === 1 && attestiert(rawNr[0], G.key), '… as the server\'s attested frame');
  KL.ws.send(JSON.stringify({ type: 'node_report_send', target_user_id: mitglied.id, space_id: HAUS, enc: 'eA==' }));
  KL.ws.send(JSON.stringify({ type: 'node_report_send', target_user_id: fremd.id, space_id: HAUS, enc: 'eA==' }));
  await pause();
  expect(nodeReport(M.frames).length === 0 && nodeReport(F.frames).length === 0, 'a member or a stranger gets no page report');
  SL.ws.send(JSON.stringify({ type: 'node_report_send', target_user_id: gruender.id, space_id: HAUS, enc: 'eA==' }));
  AL.ws.send(JSON.stringify({ type: 'node_report_send', target_user_id: gruender.id, space_id: HAUS, enc: 'eA==' }));
  await pause();
  expect(nodeReport(G.frames).length === 1, 'a scoped node or another house\'s node cannot send one');
  M.ws.send(JSON.stringify({ type: 'node_report_send', target_user_id: gruender.id, space_id: HAUS, enc: 'eA==' }));
  {
    const relay = new WebSocket(WS_URL);
    await new Promise((res) => relay.once('open', res));
    relay.send(JSON.stringify({ type: 'join', roomId: `inbox:${gruender.id}` }));
    await pause(200);
    relay.send(JSON.stringify({ type: 'node_report', space_id: HAUS, node_id: K.node.id, enc: 'Zm9yZ2Vk' }));
    await pause();
    relay.close();
  }
  expect(nodeReport(G.frames).length === 1, 'a member line cannot use the frame, a relayed node_report reaches nobody');

  console.log('\n── our age-rating floor ──');
  aufbau((await fskSet([6, 12, 16, 18])).status === 200, 'the founder opens his house from 6');
  r = await fetch(`${BASE}/admin/space-fsk-floor`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ space_id: HAUS, level: 16, from: 6, category: 'inappropriate', reason: 'x' }) });
  expect(r.status === 401 || r.status === 403, 'the floor needs the admin token');
  r = await fetch(`${BASE}/admin/space-fsk-floor`, {
    method: 'POST', headers: ADMIN_H,
    body: JSON.stringify({ space_id: HAUS, level: 16, from: 6, category: 'inappropriate', reason: 'Bilder nicht für Kinder ab 6.', by_report: true }),
  });
  await pause();
  expect(r.status === 200, 'the admin sets the floor');
  expect(G.frames.some((f) => f.type === 'space_fsk_floor' && f.space_id === HAUS), 'the founder\'s app is woken');
  let st = await fskStatus();
  expect(st.status === 200 && st.json.aregoland_floor?.level === 16 && st.json.aregoland_floor.from === 6 && st.json.aregoland_floor.reason === 'Bilder nicht für Kinder ab 6.',
    'his signed FSK status carries our statement');
  expect(JSON.stringify(st.json.fsk_stufen) === '[16,18]' && st.json.fsk_stufe === 16, '… and the raised levels: nothing below 16');
  expect(!JSON.stringify(st.json).includes(mitglied.id), '… never who reported');
  r = await fskSet([12, 16, 18]);
  expect(r.status === 403 && (await r.json()).error === 'fsk_floor', 'his own setting below our floor is refused');
  r = await fskSet([18]);
  expect(r.status === 200, 'higher he may set it himself');
  r = await fetch(`${BASE}/admin/space-fsk-floor/${encodeURIComponent(HAUS)}`, { method: 'DELETE', headers: ADMIN_H });
  st = await fskStatus();
  expect(r.status === 200 && st.json.aregoland_floor === null, 'lifted, the statement is gone');
  expect((await fskSet([6, 12, 16, 18])).status === 200, '… and he may open it again');

  console.log('\n── evidence ──');
  const fp = 'd'.repeat(64);
  r = await fetch(`${BASE}/evidence/stamp`, { method: 'POST', headers: { ...JSON_H, Origin: 'https://seite.example.org' }, body: JSON.stringify({ fingerprint: fp }) });
  const stamp = await r.json();
  expect(r.status === 200 && typeof stamp.stamped_at === 'number' && r.headers.get('access-control-allow-origin') === '*', 'a stamp through the server, from any origin');
  r = await fetch(`${BASE}/evidence/check`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ fingerprint: fp }) });
  const check = await r.json();
  expect(check.stamped_at === stamp.stamped_at && check.proof === null, 'the check answers the stamp');
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of offen) { try { ws.close(); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
