// 3510j — what a node carries, in house settings → „Knoten" (card 6.73).
//
//  * The daemon's real line (`ws-client.js` with its load meter) reports
//    `node_status` right after login; the list shows it with the server's
//    „online since".
//  * Who sees it: the founder and an admin on the founder's helper list (since
//    3510s also the only ones who pair a node). A plain member gets the list
//    (as before) without the load; an offline node carries none.
//  * A field that is no count is dropped; a member line cannot report a status.
//
// Run: `node signaling-server/space-node-load.smoke.mjs`.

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
import { createWsClient } from '../daemon/ws-client.js';
import { createLoadMeter } from '../daemon/load.js';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('space-node-load.db');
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

const HAUS = gebundeneHausKennung(gruender.id, '3510j-haus');
const ANDERES = gebundeneHausKennung(gruender.id, '3510j-anderes');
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
async function warteAuf(cond, ms = 4000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await cond()) return true; await pause(60); }
  return false;
}

let daemon = null;
try {
  const G = await mitgliedLeitung(gruender);
  const M = await mitgliedLeitung(mitglied);
  const AD = await mitgliedLeitung(admin);
  aufbau(!!G.token && !!M.token && !!AD.token, 'session tokens');
  await ankerSetzen(HAUS);
  {
    // presence list + the founder's helper list naming the admin (2957 B2)
    const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, mitglied.id, admin.id] }, { channel_id: '__helper__', reader_ids: [gruender.id, admin.id] }];
    const version = Date.now();
    const ts = Date.now();
    const r = await fetch(`${BASE}/space-channel-acl`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({
        space_id: HAUS, gruender_id: gruender.id, version, timestamp: ts, acls,
        signature: await sign(gruender.priv, `space-channel-acl|${HAUS}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
        gruender_public_key_jwk: gruender.jwk,
      }),
    });
    aufbau(r.status === 200, 'presence list and helper list published');
  }

  const K = await knotenKoppeln({ spaceId: HAUS, label: 'Haus-Knoten' });
  const KM = await knotenKoppeln({ spaceId: HAUS, label: 'Vom Admin', by: admin });

  console.log('\n── the daemon line reports ──');
  const meter = createLoadMeter({ dbPath: null });
  meter.noteReceived('space-chat-msg');
  meter.noteReceived('space-chat-msg');
  meter.noteReceived('pong');
  meter.noteSent({ type: 'node_backfill', room: 'r', targetId: 'AC-1', messages: [{}] });
  meter.noteSent({ type: 'node_backfill', room: 'r', targetId: 'AC-1', end: true, more: false });
  meter.noteSent({ type: 'node_wishes_send', target_user_id: 'AC-2', space_id: HAUS, enc: 'x' });
  meter.noteSent({ type: 'space_call_sfu_token', targetId: 'AC-3', error: 'sfu_unavailable' });
  const vorher = Date.now();
  daemon = createWsClient({
    wsUrl: WS_URL, identity: K.ident.full, pairing: { node_id: K.node.id, space_id: HAUS, scoped_rooms: [] },
    handlers: { dispatch: async () => true }, reconnectDelayMs: 60_000, log: () => {}, load: meter, statusEveryMs: 200,
  });
  daemon.start();
  const gesehen = await warteAuf(async () => (await listeVon(gruender, HAUS)).find((n) => n.id === K.node.id)?.load?.received != null);
  expect(gesehen, 'the founder sees the load of the online node');
  const last = (await listeVon(gruender, HAUS)).find((n) => n.id === K.node.id)?.load ?? {};
  expect(last.received === 2 && last.sent === 2 && last.members === 2,
    'counts as the meter took them: received without the pong, sent only what reached a member, members distinct');
  expect(last.storage_bytes === 0 && typeof last.started_at === 'string', 'storage and the daemon start are named');
  expect(typeof last.online_since === 'string' && Date.parse(last.online_since) >= vorher - 1000, '„online since" is the server\'s clock of this login');

  console.log('\n── who sees it ──');
  expect((await listeVon(admin, HAUS)).find((n) => n.id === K.node.id)?.load?.received === 2, 'an admin on the founder\'s helper list sees it');
  const fuerMitglied = await listeVon(mitglied, HAUS);
  expect(fuerMitglied.find((n) => n.id === K.node.id) && !('load' in fuerMitglied.find((n) => n.id === K.node.id)),
    'a plain member gets the node in the list, without its load');
  expect(fuerMitglied.find((n) => n.id === KM.node.id) && !('load' in fuerMitglied.find((n) => n.id === KM.node.id)),
    '… and an offline node carries no load');
  const KML = await knotenLeitung(KM);
  KML.ws.send(JSON.stringify({ type: 'node_status', started_at: 'gestern', received: 5, sent: -1, members: 1.5, storage_bytes: '9' }));
  const vomAdmin = await warteAuf(async () => (await listeVon(admin, HAUS)).find((n) => n.id === KM.node.id)?.load?.received === 5);
  expect(vomAdmin, 'the admin who paired a node sees its load');
  const km = (await listeVon(admin, HAUS)).find((n) => n.id === KM.node.id).load;
  expect(km.started_at === null && km.sent === null && km.members === null && km.storage_bytes === null,
    'a field that is no count or no time is dropped');
  M.ws.send(JSON.stringify({ type: 'node_status', received: 99 }));
  await pause();
  expect((await listeVon(gruender, HAUS)).find((n) => n.id === KM.node.id).load.received === 5, 'a member line cannot report a status');

  daemon.stop();
  daemon = null;
  const weg = await warteAuf(async () => !('load' in ((await listeVon(gruender, HAUS)).find((n) => n.id === K.node.id) ?? {})));
  expect(weg, 'the line gone — the load goes with it (the server keeps nothing)');
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  try { daemon?.stop(); } catch {}
  for (const ws of offen) { try { ws.close(); } catch {} }
  for (const d of daemonDirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
