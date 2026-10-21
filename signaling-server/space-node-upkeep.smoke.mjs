// 3510as — the house's upkeep, sent by its node (daemon/upkeep.js), at the
// server. CEO 3510by: house upkeep only, never the founder's own sign of life.
//
//   1. without the house grant the node keeps nothing alive (401/403)
//   2. with it: the house's listing stays alive (`/spaces/<id>/alive`), and a
//      hand-set FSK approval too — but only once the founder bound the row
//      (the node never binds or rewrites the founder of it)
//   3. a house that is not listed stays unlisted (`listed: false`)
//   4. another house of the same founder: nothing
//   5. the founder's account can call the listing heartbeat too; a stranger not
//
// The node side runs the daemon's own `upkeepOnce`, so its signatures are
// checked against the real server.
// Run: `node signaling-server/space-node-upkeep.smoke.mjs`.

import { confirmNodeClaim } from './test-node-confirm.mjs';
import { upkeepOnce } from '../daemon/upkeep.js';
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

const TEST_DB = smokeDbPath('space-node-upkeep.db');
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
process.env.AREGOLAND_FSK_APPROVALS = JSON.stringify({ [gebundeneHausKennung(gruender.id, '3510as-haus')]: 12 });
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

const HAUS = gebundeneHausKennung(gruender.id, '3510as-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '3510as-anderes');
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


const grantOf = (k, spaceId, active, issuedAt, extra = {}) => ({
  v: 1, space_id: spaceId, node_id: k.node.id, node_key_jwk: { kty: 'EC', crv: 'P-256', x: k.ident.jwk.x, y: k.ident.jwk.y },
  active, issued_at: issuedAt, founder_id: gruender.id,
  founder_identity_public_key_jwk: gruender.jwk, founder_account_key_jwk: gruender.jwk, founder_account_key_cert: 'c', account_signature: 's',
  ...extra,
});
async function grantPosten(by, k, spaceId, grant) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-node/grant`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': by.id },
    body: JSON.stringify({ space_id: spaceId, node_id: k.node.id, grant, granted_by: by.id, timestamp: ts,
      signature: await sign(by.priv, `space-node-grant|${spaceId}|${k.node.id}|${by.id}|${grant.issued_at}|${grant.active ? 1 : 0}|${ts}`) }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
/** The node publishes the house lists itself — signed with its node key, as the founder of the house. */
async function knotenListe(k, spaceId) {
  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, mitglied.id] }];
  const version = Date.now();
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: k.node.id, version, timestamp: ts, acls,
      signature: await sign(k.ident.priv, `space-channel-acl|${spaceId}|${k.node.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
    }),
  });
  return r.status;
}


async function grantVomGruender(k, spaceId, grant) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-node/grant`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({ space_id: spaceId, node_id: k.node.id, grant, granted_by: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-node-grant|${spaceId}|${k.node.id}|${gruender.id}|${grant.issued_at}|${grant.active ? 1 : 0}|${ts}`) }),
  });
  return r.status;
}
async function lebenszeichen(who, spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/alive`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ by: who.id, timestamp: ts, signature: await sign(who.priv, `space-alive|${spaceId}|${who.id}|${ts}`) }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function oeffentlichListen(spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/spaces`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ space_id: spaceId, name: 'Upkeep-Haus', gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `register-space|${spaceId}|${gruender.id}|${ts}`), gruender_public_key_jwk: gruender.jwk }),
  });
  aufbau(r.status === 200, `house listed ${spaceId.slice(0, 8)}`);
}
async function fskGruender() {
  const ts = Date.now();
  const r = await fetch(`${BASE}/fsk/heartbeat`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ space_id: HAUS, gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `fsk-heartbeat|${HAUS}|${gruender.id}|${ts}`), gruender_public_key_jwk: gruender.jwk }),
  });
  return r.status;
}

try {
  const G = await mitgliedLeitung(gruender);
  aufbau(!!G.token, 'session token');
  await ankerSetzen(HAUS);
  await ankerSetzen(ANDERES);
  const K = await knotenKoppeln({ spaceId: HAUS, label: 'Haupt' });
  aufbau(!!K.node?.id, 'node paired');
  const upkeep = () => upkeepOnce({ serverUrl: BASE, nodeId: K.node.id, spaceId: HAUS, privateKey: K.ident.priv });

  console.log('\n── without the house grant ──');
  await oeffentlichListen(HAUS);
  let r = await upkeep();
  const refused = (st) => st === 401 || st === 403;
  expect(refused(r.alive.status) && refused(r.fsk.status), `the node keeps nothing alive (${r.alive.status}, ${r.fsk.status})`);

  console.log('\n── with the house grant ──');
  aufbau(await grantVomGruender(K, HAUS, grantOf(K, HAUS, true, Date.now())) === 200, 'house grant');
  r = await upkeep();
  expect(r.alive.status === 200 && r.alive.json.listed === true, 'the listing stays alive');
  expect(refused(r.fsk.status), 'the FSK approval nobody bound yet: the node does not bind it');
  expect(await fskGruender() === 200, 'the founder binds it with his own heartbeat');
  r = await upkeep();
  expect(r.fsk.status === 200, 'from then on the node keeps it alive');
  expect(await fskGruender() === 200, '… and the founder still can — the node rewrote nothing');

  console.log('\n── what it does not touch ──');
  const other = await upkeepOnce({ serverUrl: BASE, nodeId: K.node.id, spaceId: ANDERES, privateKey: K.ident.priv });
  expect(refused(other.alive.status), `another house of the same founder: nothing (${other.alive.status})`);
  const unlisted = await lebenszeichen(gruender, ANDERES);
  expect(unlisted.status === 200 && unlisted.body.listed === false, 'the founder\'s heartbeat on an unlisted house lists nothing');
  const vomFremden = await lebenszeichen(fremd, HAUS);
  expect(refused(vomFremden.status), `a stranger keeps nothing alive (${vomFremden.status})`);
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of offen) { try { ws.close(); } catch {} }
  for (const d of daemonDirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
