// 3510am — the founder's house grant for a node, at the server.
//
//   1. posting it: only a device of the founder's account (not an admin, not
//      the node); only for a main node of the whole house with exactly the key
//      the grant names; newest per node
//   2. the granted node acts as the founder on a founder route of its house
//      (publishing the lists, signed with its node key) — without the grant,
//      and in another house, it does not
//   3. not on the founder's own doors: it connects no server (claim →
//      not_space_admin) and asks for no founder hand-over
//   4. a withdrawal or the node's removal ends it
//   1b. (3510gs, Aras 3510gr) the grant is kept whole — the founder's public
//      material and signature stand in the node list as posted, private key
//      parts never; a grant without that material is refused (400); a copy
//      kept stripped before 3510gs is completed by the same stamp, once; the
//      node removed, the grant goes with it
//
// Run: `node signaling-server/space-node-grant.smoke.mjs`.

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

const TEST_DB = smokeDbPath('space-node-grant.db');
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

const HAUS = gebundeneHausKennung(gruender.id, '3510am-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '3510am-anderes');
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

try {
  const G = await mitgliedLeitung(gruender);
  const AD = await mitgliedLeitung(admin);
  aufbau(!!G.token && !!AD.token, 'session tokens');
  await ankerSetzen(HAUS);
  await ankerSetzen(ANDERES);
  await listen(HAUS, [admin.id], Date.now());
  await listen(ANDERES, [], Date.now());

  const K = await knotenKoppeln({ spaceId: HAUS, label: 'Haupt' });
  const V = await knotenKoppeln({ spaceId: HAUS, label: 'Verkehr' });
  aufbau(!!K.node?.id && !!V.node?.id, 'two nodes paired');
  // V says it is a traffic node at its login (3510aj).
  const vLogin = await anmelden(V);
  vLogin.ws.close();
  {
    const ws = new WebSocket(WS_URL);
    await new Promise((r) => ws.once('open', r));
    const ts = Date.now();
    ws.send(JSON.stringify({ type: 'node_auth', node_id: V.node.id, timestamp: ts, kind: 'traffic', signature: await sign(V.ident.priv, `node-auth|${V.node.id}|${ts}`) }));
    await pause(500);
    offen.push(ws);
  }

  console.log('\n── posting the grant ──');
  expect(await knotenListe(K, HAUS) !== 200, 'before any grant the node publishes nothing for the house');
  let t = Date.now();
  let r = await grantPosten(admin, K, HAUS, grantOf(K, HAUS, true, t));
  expect(r.status === 403 && r.body.error === 'not_founder', 'an admin posts no house grant → 403 not_founder');
  r = await grantPosten({ id: K.node.id, priv: K.ident.priv }, K, HAUS, grantOf(K, HAUS, true, t));
  expect(r.status === 401 || r.status === 403, 'the node grants itself nothing');
  r = await grantPosten(gruender, V, HAUS, grantOf(V, HAUS, true, t));
  expect(r.status === 409 && r.body.error === 'node_not_grantable', 'a traffic node gets no house grant → 409');
  r = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t, { node_key_jwk: { kty: 'EC', crv: 'P-256', x: V.ident.jwk.x, y: V.ident.jwk.y } }));
  expect(r.status === 409 && r.body.error === 'node_not_grantable', 'a grant naming another key → 409');
  r = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t, { founder_id: admin.id }));
  expect(r.status === 409 && r.body.error === 'founder_mismatch', 'a grant in another founder\'s name → 409');
  r = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t));
  expect(r.status === 200 && r.body.active === true, 'the founder grants the main node');
  r = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t));
  expect(r.status === 409 && r.body.error === 'stale_grant', 'the same stamp again → 409 stale_grant');
  const liste = await (async () => {
    const ts = Date.now();
    const res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(HAUS)}`, {
      headers: { 'x-aregoland-id': gruender.id, 'x-aregoland-signature': await sign(gruender.priv, `list-nodes|${HAUS}|${gruender.id}|${ts}`), 'x-aregoland-timestamp': String(ts) },
    });
    return (await res.json()).nodes ?? [];
  })();
  expect(liste.find((n) => n.id === K.node.id)?.grant_issued_at === t, 'the node list names the stamp the server holds');
  {
    const g = liste.find((n) => n.id === K.node.id)?.grant;
    expect(!!g && g.account_signature === 's' && g.founder_account_key_cert === 'c' && g.founder_account_key_jwk?.x === gruender.jwk.x
      && g.founder_identity_public_key_jwk?.y === gruender.jwk.y && g.founder_identity_public_key_jwk?.d === undefined,
      '3510gs: the node list carries the whole grant — public material and signature');
    let t2 = t + 1;
    let r2 = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t2, { account_signature: undefined }));
    expect(r2.status === 400 && r2.body.error === 'grant_format', '3510gs: a grant without its signature → 400 grant_format');
    r2 = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t2, { founder_account_key_jwk: { ...gruender.jwk, d: 'secret' } }));
    expect(r2.status === 400, '3510gs: a key with a private part → 400');
    // A copy kept before 3510gs: stripped of the founder's material.
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(TEST_DB);
    const row = db.prepare('SELECT grant_json FROM space_nodes WHERE id = ?').get(K.node.id);
    const stripped = JSON.parse(row.grant_json);
    for (const k of ['founder_identity_public_key_jwk', 'founder_account_key_jwk', 'founder_account_key_cert', 'account_signature']) delete stripped[k];
    db.prepare('UPDATE space_nodes SET grant_json = ? WHERE id = ?').run(JSON.stringify(stripped), K.node.id);
    db.close();
    r2 = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t));
    expect(r2.status === 200, '3510gs: a stripped copy is completed by the same stamp');
    r2 = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t));
    expect(r2.status === 409 && r2.body.error === 'stale_grant', '3510gs: once whole, the same stamp again → 409 stale_grant');
  }

  console.log('\n── the granted node acts for the founder ──');
  expect(await knotenListe(K, HAUS) === 200, 'it publishes the house lists, signed with its node key');
  expect(await knotenListe(K, ANDERES) !== 200, 'not those of another house of the same founder');

  console.log('\n── not on the founder\'s own doors ──');
  {
    const tok = 'tok' + randomBytes(16).toString('hex');
    const nk = await daemonIdentity();
    const aTs = Date.now();
    await fetch(`${BASE}/space-node/announce`, { method: 'POST', headers: JSON_H,
      body: JSON.stringify({ token: tok, public_key: nk.jwk, label: 'x', signature: await sign(nk.priv, `announce|${tok}|${aTs}`), timestamp: aTs }) });
    const cTs = Date.now();
    const c = await fetch(`${BASE}/space-node/claim`, { method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': K.node.id },
      body: JSON.stringify({ token: tok, space_id: HAUS, scoped_rooms: [], label: 'x', claimed_by: K.node.id, propose: true, timestamp: cTs,
        signature: await sign(K.ident.priv, `claim|${tok}|${HAUS}|${K.node.id}|${cTs}`) }) });
    expect(c.status === 403 && (await c.json()).error === 'not_space_admin', 'it connects no server → 403 not_space_admin');
  }
  {
    const ts = Date.now();
    const tr = await fetch(`${BASE}/space-founder-transfer-request`, { method: 'POST', headers: JSON_H,
      body: JSON.stringify({ space_id: HAUS, gruender_id: K.node.id, neuer_gruender_id: mitglied.id, empfaenger_name: 'X', institution: 'Y',
        email: 'x@example.org', begruendung: 'Test', uebergabe: { v: 1 }, timestamp: ts,
        signature: await sign(K.ident.priv, `space-founder-transfer-request|${HAUS}|${K.node.id}|${mitglied.id}|${ts}`) }) });
    expect(tr.status === 403, `it asks for no founder hand-over → 403 (${tr.status})`);
  }

  console.log('\n── 3510hb: a house profile lists the nodes with its own key ──');
  {
    // A profile is proven on the line by token (`auth_identity`), never by a
    // live key — like this identity, which never logged in.
    const profil = await makeIdentity();
    const versuch = async (jwk) => {
      const ts = Date.now();
      const res = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(HAUS)}`, {
        headers: { 'x-aregoland-id': profil.id, 'x-aregoland-signature': await sign(profil.priv, `list-nodes|${HAUS}|${profil.id}|${ts}`),
          'x-aregoland-timestamp': String(ts), ...(jwk ? { 'x-aregoland-pubkey': JSON.stringify(jwk) } : {}) },
      });
      return { status: res.status, nodes: res.ok ? (await res.json()).nodes ?? [] : [] };
    };
    const mit = await versuch(profil.jwk);
    expect(mit.status === 200 && !!mit.nodes.find((n) => n.id === K.node.id)?.grant,
      `3510hb: with its self-certifying key it gets the list, grant included (${mit.status})`);
    expect((await versuch(null)).status === 401, '3510hb: without a key and without a live login → 401');
    expect((await versuch(fremd.jwk)).status === 401, '3510hb: another identity\'s key → 401');
  }

  console.log('\n── withdrawn, then removed ──');
  t += 10;
  r = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, false, t));
  expect(r.status === 200 && r.body.active === false, 'the founder takes the grant back');
  expect(await knotenListe(K, HAUS) !== 200, 'after the withdrawal it publishes nothing any more');
  t += 10;
  r = await grantPosten(gruender, K, HAUS, grantOf(K, HAUS, true, t));
  expect(r.status === 200 && await knotenListe(K, HAUS) === 200, 'granted again, it acts again');
  const dts = Date.now();
  const del = await fetch(`${BASE}/space-node/${encodeURIComponent(K.node.id)}`, { method: 'DELETE', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({ revoked_by: gruender.id, timestamp: dts, signature: await sign(gruender.priv, `revoke|${K.node.id}|${gruender.id}|${dts}`) }) });
  expect(del.status === 200 && await knotenListe(K, HAUS) !== 200, 'removed, the node acts no more');
  {
    const { default: Database } = await import('better-sqlite3');
    const db = new Database(TEST_DB);
    const row = db.prepare('SELECT grant_json, status FROM space_nodes WHERE id = ?').get(K.node.id);
    db.close();
    expect(row?.status === 'revoked' && row.grant_json === null, '3510gs: removed, its grant with the founder\'s public material goes too');
  }
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  for (const ws of offen) { try { ws.close(); } catch {} }
  for (const d of daemonDirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
