// 3510s — a house's servers are connected by its founder and his admins only
// (Aras 3510p: „Dass ein Mitglied einen Knoten aufstellt, ist total falsch").
//
//  * Pairing: a member and a stranger get the same `403 not_space_admin`; an
//    admin on the founder's helper list and the founder pair.
//  * Renaming: founder and admin yes, a member `403 not_space_admin`.
//  * Removing: an admin removes a node the founder paired.
//  * A node whose setter is no admin any more (taken off the founder's list)
//    is removed at its next login, and gets no copies meanwhile once checked.
//
// Run: `node signaling-server/space-node-admins.smoke.mjs`.

import { confirmNodeClaim } from './test-node-confirm.mjs';
import { unlinkSync, existsSync } from 'fs';
import { createHmac, randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { loadOrCreateIdentity, importPrivateKey } from '../daemon/identity.js';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('space-node-admins.db');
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
const admin = await makeIdentity();
const alle = [gruender, mitglied, fremd, admin];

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

const HAUS = gebundeneHausKennung(gruender.id, '3510s-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '3510s-anderes');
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
const daemonDirs = [];
async function daemonIdentity() {
  const dir = mkdtempSync(join(tmpdir(), 'node-load-'));
  daemonDirs.push(dir);
  const full = await loadOrCreateIdentity(dir);
  return { priv: await importPrivateKey(full.privateKeyJwk), jwk: full.publicKeyJwk, full, dir };
}
async function knotenKoppeln({ spaceId, label, scoped = [], by = gruender }) {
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
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': by.id },
    body: JSON.stringify({
      token, space_id: spaceId, scoped_rooms: scoped, label, claimed_by: by.id,
      signature: await sign(by.priv, `claim|${token}|${spaceId}|${by.id}|${cTs}`), timestamp: cTs,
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

async function listeVon(who, spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(spaceId)}`, {
    headers: {
      'x-aregoland-id': who.id,
      'x-aregoland-signature': await sign(who.priv, `list-nodes|${spaceId}|${who.id}|${ts}`),
      'x-aregoland-timestamp': String(ts),
    },
  });
  return (await r.json()).nodes ?? [];
}
async function koppelVersuch(by, spaceId) {
  const ident = await daemonIdentity();
  const token = ('tok' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, 'x').slice(0, 40);
  const aTs = Date.now();
  await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ token, public_key: ident.jwk, label: 'x', signature: await sign(ident.priv, `announce|${token}|${aTs}`), timestamp: aTs }),
  });
  const cTs = Date.now();
  const r = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': by.id },
    body: JSON.stringify({
      token, space_id: spaceId, scoped_rooms: [], label: 'x', claimed_by: by.id,
      signature: await sign(by.priv, `claim|${token}|${spaceId}|${by.id}|${cTs}`), timestamp: cTs,
    }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function umbenennen(who, nodeId, label) {
  const ts = Date.now();
  return fetch(`${BASE}/space-node-label`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': who.id },
    body: JSON.stringify({ node_id: nodeId, label, renamed_by: who.id, signature: await sign(who.priv, `relabel|${nodeId}|${label}|${who.id}|${ts}`), timestamp: ts }),
  });
}
async function entfernen(who, nodeId) {
  const ts = Date.now();
  return fetch(`${BASE}/space-node/${nodeId}`, {
    method: 'DELETE', headers: { ...JSON_H, 'x-aregoland-id': who.id },
    body: JSON.stringify({ revoked_by: who.id, timestamp: ts, signature: await sign(who.priv, `revoke|${nodeId}|${who.id}|${ts}`) }),
  });
}
async function listen(spaceId, admins, version) {
  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, mitglied.id, admin.id] }, { channel_id: '__helper__', reader_ids: [gruender.id, ...admins] }];
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruender.id, version, timestamp: ts, acls,
      signature: await sign(gruender.priv, `space-channel-acl|${spaceId}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  aufbau(r.status === 200, `lists published (admins: ${admins.length})`);
}
async function anmelden(k) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r) => ws.once('open', r));
  const frames = [];
  ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch {} });
  const ts = Date.now();
  ws.send(JSON.stringify({ type: 'node_auth', node_id: k.node.id, timestamp: ts, signature: await sign(k.ident.priv, `node-auth|${k.node.id}|${ts}`) }));
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && !frames.some((f) => f.type === 'node_auth_ok' || f.type === 'node_auth_error')) await pause(30);
  offen.push(ws);
  return { ws, frames };
}

try {
  const G = await mitgliedLeitung(gruender);
  const M = await mitgliedLeitung(mitglied);
  const AD = await mitgliedLeitung(admin);
  const F = await mitgliedLeitung(fremd);
  aufbau(!!G.token && !!M.token && !!AD.token && !!F.token, 'session tokens');
  await ankerSetzen(HAUS);
  let version = Date.now();
  await listen(HAUS, [admin.id], version);

  console.log('\n── pairing ──');
  const vomMitglied = await koppelVersuch(mitglied, HAUS);
  expect(vomMitglied.status === 403 && vomMitglied.body.error === 'not_space_admin' && !vomMitglied.body.node,
    'a member pairs no node → 403 not_space_admin, nothing created');
  const vomFremden = await koppelVersuch(fremd, HAUS);
  expect(vomFremden.status === 403 && JSON.stringify(vomFremden.body) === JSON.stringify(vomMitglied.body), 'a stranger gets the very same answer');
  const KA = await knotenKoppeln({ spaceId: HAUS, label: 'Vom Admin', by: admin });
  expect(!!KA.node?.id, 'an admin on the founder\'s helper list pairs a node');
  const KG = await knotenKoppeln({ spaceId: HAUS, label: 'Vom Gründer' });
  expect(!!KG.node?.id, 'the founder pairs a node');

  console.log('\n── renaming and removing ──');
  let r = await umbenennen(mitglied, KG.node.id, 'Meins');
  expect(r.status === 403 && (await r.json()).error === 'not_space_admin', 'a member renames nothing → 403 not_space_admin');
  r = await umbenennen(admin, KG.node.id, 'Haus-Server');
  expect(r.status === 200, 'an admin renames the founder\'s node');
  r = await umbenennen(gruender, KA.node.id, 'Admin-Server');
  expect(r.status === 200, 'the founder renames the admin\'s node');
  r = await entfernen(mitglied, KG.node.id);
  expect(r.status === 403, 'a member removes nothing');
  const KX = await knotenKoppeln({ spaceId: HAUS, label: 'Zum Entfernen' });
  r = await entfernen(admin, KX.node.id);
  expect(r.status === 200, 'an admin removes a node the founder paired');

  console.log('\n── an admin taken off the list ──');
  const vorher = await anmelden(KA);
  expect(vorher.frames.some((f) => f.type === 'node_auth_ok'), 'while he is admin, his node logs in');
  vorher.ws.close();
  // 3510al: he proposes one more node; its owner confirms only after he is off the list.
  const spaet = await daemonIdentity();
  const spaetToken = ('tok' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, 'x').slice(0, 40);
  let ts2 = Date.now();
  r = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ token: spaetToken, public_key: spaet.jwk, label: 'Spät', signature: await sign(spaet.priv, `announce|${spaetToken}|${ts2}`), timestamp: ts2 }),
  });
  ts2 = Date.now();
  r = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': admin.id },
    body: JSON.stringify({ token: spaetToken, space_id: HAUS, scoped_rooms: [], label: 'Spät', claimed_by: admin.id, signature: await sign(admin.priv, `claim|${spaetToken}|${HAUS}|${admin.id}|${ts2}`), timestamp: ts2, propose: true }),
  });
  expect(r.status === 200, 'while he is admin, he proposes a node');
  version += 1;
  await listen(HAUS, [], version);
  r = await confirmNodeClaim(BASE, { token: spaetToken, spaceId: HAUS, nodePrivateKey: spaet.priv });
  expect(r.status === 403 && (await r.json()).error === 'not_space_admin',
    'off the list before the node confirmed, his proposal creates no node → 403 not_space_admin');
  const danach = await anmelden(KA);
  expect(danach.frames.some((f) => f.type === 'node_auth_error' && f.error === 'node_revoked') && !danach.frames.some((f) => f.type === 'node_auth_ok'),
    'off the list, his node is turned away at its next login');
  // 3278n: the founder's line hears it at once (his open node list reloads);
  // the admin who lost the role does not.
  const gehoert = (L) => L.frames.some((f) => f.type === 'space_node_revoked' && f.id === KA.node.id && f.space_id === HAUS);
  for (let i = 0; i < 50 && !gehoert(G); i++) await pause(30);
  expect(gehoert(G), 'the founder\'s line gets space_node_revoked for that node');
  expect(!gehoert(AD), '… the former admin\'s line does not');
  const liste = await (async () => {
    const ts = Date.now();
    const res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(HAUS)}&include_revoked=1`, {
      headers: { 'x-aregoland-id': gruender.id, 'x-aregoland-signature': await sign(gruender.priv, `list-nodes|${HAUS}|${gruender.id}|${ts}`), 'x-aregoland-timestamp': String(ts) },
    });
    return (await res.json()).nodes ?? [];
  })();
  expect(liste.find((n) => n.id === KA.node.id)?.status === 'revoked', '… and removed for good (the founder\'s list shows it revoked)');
  const gruenderNode = await anmelden(KG);
  expect(gruenderNode.frames.some((f) => f.type === 'node_auth_ok'), 'the founder\'s node still logs in');
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of offen) { try { ws.close(); } catch {} }
  for (const d of daemonDirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
