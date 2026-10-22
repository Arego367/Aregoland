// 3510cn — a member's 1:1 Olm line to the house's node, and the node cut off
// when the house removes it (POST /space-node/olm, `node_olm_bundle`,
// DELETE /space-node → `space_node_revoked`; card 6.73).
//
// The node is the real daemon on a real line: createWsClient + createHandlers
// + its Olm account (daemon/node-olm.js) + the removal (daemon/revocation.js),
// against this server in-process. Measured:
//   1. after login the node's bundle is on its row and GET /space-nodes serves
//      it; a bundle its node key did not sign is not taken
//   2. a member's message reaches the node and opens there (its own signed
//      bundle travels along); a stranger's gets `delivered:false` and nothing
//      arrives; an unproven sender gets 401
//   3. only while the house grant holds: withdrawn → not delivered
//   3b. (3510cu) the node learns the house's founder at login; a large body
//      (a house state) passes only for a sender proven by its session token
//   3c. (3510cq) the bundle keeps KeyPackages the node key signed (drops
//      others), and a frame of the house's `space-mls:` room reaches the node
//   3d. (3510cy) the node writes to a member (`node_olm_send` → `node_olm_from`,
//      node stamped); not to a stranger, not without the grant
//   3e. (3510db) the node publishes the house's lists on its line: taken with
//      the grant, refused without
//   3f. (3510dn) a member's sync request reaches the node only when no
//      founder device is online
//   3g. (3510do) a join request with the founder's guest code reaches the node
//      when no founder device is online; the node's answer is the founder's
//      (the asker gets it with the node and its grant, also on
//      GET /join-requests/mine); no code, an admin code, a founder online →
//      not to the node and its answer refused; a frame the server writes to a
//      node, relayed into a house room by a member, never reaches the node
//   3h. (3510eo) a request without a code reaches the node too (`invite:
//      false`, with the copy sealed for it); its answer needs the admin who
//      decided — a rejection too; the node list carries the node's grant
//   3i. (3510dd) the node asks whether a founder device is online and learns
//      the newest commit epoch the room relayed; its commit reaches a member's
//      line in the room, the node as sender; one naming someone else does not
//   4. DELETE: the node is told on its line and deletes every key (Olm,
//      identity file, mark), the list shows no bundle any more, nothing is
//      delivered, and the daemon does not log in again
//
// Run: `node signaling-server/node-olm-relay.smoke.mjs`.

import { confirmNodeClaim } from './test-node-confirm.mjs';
import { unlinkSync, existsSync, mkdtempSync, rmSync } from 'fs';
import { randomBytes, webcrypto } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { loadOrCreateIdentity, importPrivateKey } from '../daemon/identity.js';
import { openDaemonStore } from '../daemon/store.js';
import { createHandlers } from '../daemon/handlers.js';
import { createWsClient } from '../daemon/ws-client.js';
import { createNodeOlm } from '../daemon/node-olm.js';
import { wipeNodeKeys, revokedMark } from '../daemon/revocation.js';
import { loadOlmCore } from '../daemon/olm-core.js';
import { canonicalBundleString, canonicalOlmBundleString } from '../daemon/member-bundle.js';
import { canonicalNodeMlsKeyPackagesString } from '../daemon/node-mls.js';
import { signWithKey } from '../daemon/identity.js';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('node-olm-relay.db');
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
const neu = await makeIdentity();
const neu2 = await makeIdentity();
const neu3 = await makeIdentity();
const neu4 = await makeIdentity();
const alle = [gruender, mitglied, fremd, neu, neu2, neu3, neu4];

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

const HAUS = gebundeneHausKennung(gruender.id, '3510cn-haus');
const offen = [];
const dirs = [];
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await pause(50); } return false; };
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
  const acls = [{ channel_id: '__call__', reader_ids: leserIds }];
  const version = Date.now();
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruender.id, version, timestamp: ts, acls,
      signature: await sign(gruender.priv, `space-channel-acl|${spaceId}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  aufbau(r.status === 200, 'house list published');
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
  aufbau(r.status === 200, 'anchor');
}
async function mitgliedLeitung(who) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const key = randomBytes(32).toString('hex');
  const frames = [];
  ws.on('message', (m) => { try { frames.push(JSON.parse(m.toString())); } catch {} });
  const proof = await lineProof(ws, who, 'auth', { frameKey: key });
  ws.send(JSON.stringify({ type: 'auth', ...proof, frame_key: key, watchIds: [], fsk_stufe: 18 }));
  await until(() => frames.some((f) => f.type === 'auth_ok'), 5000);
  offen.push(ws);
  return { ws, frames };
}
async function knotenKoppeln(spaceId) {
  const dir = mkdtempSync(join(tmpdir(), 'node-olm-relay-'));
  dirs.push(dir);
  const full = await loadOrCreateIdentity(dir);
  const priv = await importPrivateKey(full.privateKeyJwk);
  const token = ('tok' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, 'x').slice(0, 40);
  const aTs = Date.now();
  let r = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({ token, public_key: full.publicKeyJwk, label: 'Haupt', signature: await sign(priv, `announce|${token}|${aTs}`), timestamp: aTs }),
  });
  aufbau(r.status === 200, 'announce');
  const cTs = Date.now();
  r = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({ token, space_id: spaceId, scoped_rooms: [], label: 'Haupt', claimed_by: gruender.id,
      signature: await sign(gruender.priv, `claim|${token}|${spaceId}|${gruender.id}|${cTs}`), timestamp: cTs }),
  });
  aufbau(r.status === 200, 'claim');
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: priv })).json();
  return { dir, full, priv, node };
}
const grantOf = (k, active, issuedAt) => ({
  v: 1, space_id: HAUS, node_id: k.node.id, node_key_jwk: { kty: 'EC', crv: 'P-256', x: k.full.publicKeyJwk.x, y: k.full.publicKeyJwk.y },
  active, issued_at: issuedAt, founder_id: gruender.id,
  founder_identity_public_key_jwk: gruender.jwk, founder_account_key_jwk: gruender.jwk, founder_account_key_cert: 'c', account_signature: 's',
});
async function grantPosten(k, grant) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-node/grant`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({ space_id: HAUS, node_id: k.node.id, grant, granted_by: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-node-grant|${HAUS}|${k.node.id}|${gruender.id}|${grant.issued_at}|${grant.active ? 1 : 0}|${ts}`) }),
  });
  return r.status;
}
async function knotenListe(who, { includeRevoked = false } = {}) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(HAUS)}${includeRevoked ? '&include_revoked=1' : ''}`, {
    headers: { 'x-aregoland-id': who.id, 'x-aregoland-signature': await sign(who.priv, `list-nodes|${HAUS}|${who.id}|${ts}`), 'x-aregoland-timestamp': String(ts) },
  });
  return (await r.json()).nodes ?? [];
}

// A member device's Olm side, with its own signed bundle (the app's form).
const core = await loadOlmCore();
async function olmSeite(who) {
  const account = new core.OlmAccount();
  account.generateFallbackKey();
  const unsigned = { v: 1, deviceId: who.id, signalIdentityKey: 'sigid', registrationId: 7, signedPreKeyId: 1, signedPreKey: 'spk', signedPreKeySignature: 'spks' };
  const olm = { identityKey: account.curve25519Key(), fallbackKey: account.fallbackKey() };
  const bundle = { ...unsigned, accountSig: await sign(who.priv, canonicalBundleString(unsigned)),
    olm: { ...olm, sig: await sign(who.priv, canonicalOlmBundleString(unsigned, olm)) } };
  return { account, bundle, session: null };
}
async function senden(who, seite, nodeId, keys, payload, { badSignature = false, token = null } = {}) {
  seite.session ??= seite.account.createOutboundSession(keys.identityKey, keys.fallbackKey);
  const e = seite.session.encrypt(new TextEncoder().encode(JSON.stringify(payload)));
  const olm_message = { type: e.messageType, body: Buffer.from(e.body).toString('base64') };
  e.free();
  const ts = Date.now();
  const signature = await sign(who.priv, `space-node-olm|${HAUS}|${who.id}|${nodeId}|${badSignature ? ts + 1 : ts}`);
  const r = await fetch(`${BASE}/space-node/olm`, {
    method: 'POST', headers: token ? { ...JSON_H, 'x-session-token': token } : JSON_H,
    body: JSON.stringify({ space_id: HAUS, node_id: nodeId, sender_device_id: who.id, olm_message,
      sender_public_key_jwk: who.jwk, sender_bundle: seite.bundle, signature, timestamp: ts }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

let wsClient = null;
try {
  const gruenderLine = await mitgliedLeitung(gruender);
  const mitgliedLine = await mitgliedLeitung(mitglied);
  const fremdLine = await mitgliedLeitung(fremd);
  await ankerSetzen(HAUS);
  await listePublizieren(HAUS, [gruender.id, mitglied.id]);
  const K = await knotenKoppeln(HAUS);
  aufbau(!!K.node?.id, 'node paired');
  aufbau(await grantPosten(K, grantOf(K, true, Date.now())) === 200, 'house grant');

  // The daemon, as index.js wires it.
  const store = openDaemonStore(K.dir);
  const nodeOlm = await createNodeOlm({ db: store.db, identity: K.full, nodeId: K.node.id });
  const angekommen = [];
  const mlsFrames = [];
  const aclResults = [];
  const syncRequests = [];
  const joinAsks = [];
  const joinResults = [];
  const founderAnswers = [];
  const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: HAUS, nodeOlm,
    olmKinds: { probe: async (x) => { angekommen.push(x); } },
    nodeMls: { handleBroadcast: async (f) => { mlsFrames.push(f); } },
    houseLists: { onResult: (m) => { aclResults.push(m); } },
    houseSync: { answer: async (m) => { syncRequests.push(m); } },
    admission: { receive: async (m) => { joinAsks.push(m); }, onResult: async (m) => { joinResults.push(m); } },
    mlsCommitter: { onFounderOnline: (m) => { founderAnswers.push(m); } } });
  let revoked = 0;
  let logins = 0;
  let founderAnchor = null;
  wsClient = createWsClient({
    wsUrl: WS_URL, identity: K.full, pairing: { node_id: K.node.id, space_id: HAUS, scoped_rooms: [] }, handlers,
    reconnectDelayMs: 200, log: () => {},
    onAuthOk: async (auth) => { logins++; founderAnchor = auth?.founder_id ?? null; wsClient.send({ type: 'node_olm_bundle', bundle: await nodeOlm.bundle() }); },
    onRevoked: () => { revoked++; wsClient.stop(); wipeNodeKeys({ db: store.db, dataDir: K.dir, identity: K.full, nodeId: K.node.id, nodeOlm }); },
  });
  wsClient.start();
  aufbau(await until(() => logins === 1), 'node logged in');

  console.log('\n── 1. the node\'s bundle ──');
  let bundleImList = null;
  await until(async () => { bundleImList = (await knotenListe(mitglied)).find((n) => n.id === K.node.id)?.olm_bundle; return !!bundleImList; });
  expect(bundleImList?.olm?.identityKey === nodeOlm.identityKey() && bundleImList?.olm?.fallbackKey === nodeOlm.fallbackKey(),
    'its bundle is on its row and in GET /space-nodes');
  const echt = await nodeOlm.bundle();
  wsClient.send({ type: 'node_olm_bundle', bundle: { ...echt, olm: { ...echt.olm, identityKey: new core.OlmAccount().curve25519Key() } } });
  await pause(400);
  expect((await knotenListe(mitglied)).find((n) => n.id === K.node.id)?.olm_bundle?.olm?.identityKey === nodeOlm.identityKey(),
    'a bundle its node key did not sign is not taken');

  console.log('\n── 2. a member writes to the node ──');
  const keys = bundleImList.olm;
  const M = await olmSeite(mitglied);
  let r = await senden(mitglied, M, K.node.id, keys, { kind: 'probe', n: 1 });
  expect(r.status === 200 && r.body.delivered === true, 'delivered to the node\'s line');
  expect(await until(() => angekommen.some((x) => x.message.n === 1 && x.sender === mitglied.id)), '… and opened there, from the member');
  r = await senden(mitglied, M, K.node.id, keys, { kind: 'probe', n: 2 });
  expect(r.body.delivered === true && await until(() => angekommen.some((x) => x.message.n === 2)), 'the next one follows on the session');
  const F = await olmSeite(fremd);
  const vorher = angekommen.length;
  r = await senden(fremd, F, K.node.id, keys, { kind: 'probe', n: 3 });
  await pause(300);
  expect(r.status === 200 && r.body.delivered === false && angekommen.length === vorher,
    'a stranger: `delivered:false`, nothing arrives (the same answer as an offline node)');
  r = await senden(mitglied, await olmSeite(mitglied), K.node.id, keys, { kind: 'probe', n: 4 }, { badSignature: true });
  expect(r.status === 401, 'an unproven sender → 401');

  console.log('\n── 3d. the node writes to a member (3510cy) ──');
  const fromNode = (line, body) => line.frames.find((f) => f.type === 'node_olm_from' && f.olm_message?.body === body);
  wsClient.send({ type: 'node_olm_send', space_id: HAUS, target_device_id: mitglied.id, olm_message: { type: 0, body: 'Tk9ERS0x' } });
  expect(await until(() => !!fromNode(mitgliedLine, 'Tk9ERS0x'), 3000)
    && fromNode(mitgliedLine, 'Tk9ERS0x').node_id === K.node.id && fromNode(mitgliedLine, 'Tk9ERS0x').space_id === HAUS,
    'the member gets `node_olm_from`, node and house stamped');
  wsClient.send({ type: 'node_olm_send', space_id: HAUS, target_device_id: fremd.id, olm_message: { type: 0, body: 'Tk9ERS0y' } });
  await pause(400);
  expect(!fromNode(fremdLine, 'Tk9ERS0y'), 'a stranger gets nothing');

  console.log('\n── 3e. the node publishes the house lists (3510db) ──');
  const aclVersion = Date.now() + 1;
  wsClient.send({ type: 'node_channel_acl', space_id: HAUS, version: aclVersion, acls: [{ channel_id: '__call__', reader_ids: [gruender.id, mitglied.id] }, { channel_id: 'ch-x', reader_ids: [mitglied.id] }] });
  expect(await until(() => aclResults.some((m) => m.version === aclVersion), 3000) && aclResults.find((m) => m.version === aclVersion).ok === true,
    'with the grant the server takes the node\'s lists');
  wsClient.send({ type: 'node_channel_acl', space_id: HAUS, version: aclVersion, acls: [] });
  expect(await until(() => aclResults.filter((m) => m.version === aclVersion).length === 2, 3000)
    && aclResults.filter((m) => m.version === aclVersion)[1].error === 'stale_version', 'the same version twice → stale (the founder\'s rule)');

  console.log('\n── 3. only while the house grant holds ──');
  const t0 = Date.now() + 1000;
  aufbau(await grantPosten(K, grantOf(K, false, t0)) === 200, 'grant withdrawn');
  r = await senden(mitglied, M, K.node.id, keys, { kind: 'probe', n: 5 });
  expect(r.body.delivered === false, 'withdrawn → not delivered');
  wsClient.send({ type: 'node_olm_send', space_id: HAUS, target_device_id: mitglied.id, olm_message: { type: 1, body: 'Tk9ERS0z' } });
  await pause(400);
  expect(!fromNode(mitgliedLine, 'Tk9ERS0z'), 'withdrawn → the node writes to nobody');
  const aclLate = Date.now() + 2;
  wsClient.send({ type: 'node_channel_acl', space_id: HAUS, version: aclLate, acls: [] });
  expect(await until(() => aclResults.some((m) => m.version === aclLate), 3000) && aclResults.find((m) => m.version === aclLate).error === 'no_grant',
    'withdrawn → the node\'s lists are refused');
  aufbau(await grantPosten(K, grantOf(K, true, t0 + 1000)) === 200, 'grant again');
  r = await senden(mitglied, M, K.node.id, keys, { kind: 'probe', n: 6 });
  expect(r.body.delivered === true, 'granted again → delivered');

  console.log('\n── 3b. the house state\'s way (3510cu) ──');
  expect(founderAnchor === gruender.id, 'node_auth_ok names the house\'s founder as the server anchors it');
  const big = { kind: 'probe', n: 8, pad: 'x'.repeat(100 * 1024) };
  r = await senden(mitglied, M, K.node.id, keys, big);
  expect(r.status === 413, `a 100 KiB body without a session → 413 (${r.status})`);
  const token = mitgliedLine.frames.find((f) => f.type === 'auth_ok')?.session_token;
  aufbau(!!token, 'member session token');
  r = await senden(mitglied, M, K.node.id, keys, { ...big, n: 9 }, { token });
  expect(r.status === 200 && r.body.delivered === true && await until(() => angekommen.some((x) => x.message.n === 9)),
    '… with the member\'s session it is delivered and opens at the node');

  console.log('\n── 3c. MLS (3510cq) ──');
  const kps = ['QUFBQUFBQUFBQUFBQUFBQUFB', 'QkJCQkJCQkJCQkJCQkJCQkJC'];
  const nodeSign = await importPrivateKey(K.full.privateKeyJwk);
  const mlsSig = await signWithKey(nodeSign, canonicalNodeMlsKeyPackagesString(K.node.id, kps));
  wsClient.send({ type: 'node_olm_bundle', bundle: { ...(await nodeOlm.bundle()), mls: { keyPackages: kps, sig: mlsSig } } });
  let mlsImList = null;
  await until(async () => { mlsImList = (await knotenListe(mitglied)).find((n) => n.id === K.node.id)?.olm_bundle?.mls; return !!mlsImList; });
  expect(mlsImList?.keyPackages?.join() === kps.join() && mlsImList.sig === mlsSig, 'KeyPackages the node key signed stay on its bundle');
  wsClient.send({ type: 'node_olm_bundle', bundle: { ...(await nodeOlm.bundle()), mls: { keyPackages: [kps[1]], sig: mlsSig } } });
  await pause(400);
  expect(!(await knotenListe(mitglied)).find((n) => n.id === K.node.id)?.olm_bundle?.mls, 'KeyPackages under a signature that does not hold are dropped');
  const mlsLine = await mitgliedLeitung(gruender);
  mlsLine.ws.send(JSON.stringify({ type: 'join', roomId: `space-mls:${HAUS}` }));
  await until(() => mlsLine.frames.some((f) => f.type === 'joined' || f.type === 'room_joined' || f.type === 'join_ok'), 3000);
  mlsLine.ws.send(JSON.stringify({ algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'Q09NTUlU', epoch: 3, senderRegistrationId: 1, senderDeviceId: gruender.id, room: `space-mls:${HAUS}` }));
  expect(await until(() => mlsFrames.some((f) => f.msg === 'Q09NTUlU' && f.room === `space-mls:${HAUS}`), 3000),
    'a frame of the house\'s space-mls: room reaches the node, its room named');

  console.log('\n── 3f. a sync request with the founder away (3510dn) ──');
  const askSync = async () => {
    const ts = Date.now();
    return fetch(`${BASE}/space-sync-request`, { method: 'POST', headers: JSON_H, body: JSON.stringify({
      founder_id: gruender.id, requester_id: mitglied.id, space_id: HAUS, timestamp: ts, requester_public_key_jwk: mitglied.jwk,
      signature: await sign(mitglied.priv, `space-sync-request|${HAUS}|${mitglied.id}|${ts}`) }) });
  };
  expect((await askSync()).status === 200, 'setup: the request is taken');
  await pause(400);
  expect(syncRequests.length === 0, 'a founder device is online → the request goes to it, not to the node');
  gruenderLine.ws.close();
  mlsLine.ws.close();
  await pause(400);
  await askSync();
  expect(await until(() => syncRequests.some((m) => m.requester_id === mitglied.id && m.space_id === HAUS), 3000),
    'no founder device online → the node gets the request, the requester stamped');

  console.log('\n── 3g. a founder\'s invite with the founder away (3510do) ──');
  const einladen = async (role) => {
    const ts = Date.now();
    const res = await fetch(`${BASE}/invite`, { method: 'POST', headers: JSON_H, body: JSON.stringify({
      spaceId: HAUS, spaceName: '', role, founderId: gruender.id, timestamp: ts, founder_public_key_jwk: gruender.jwk,
      signature: await sign(gruender.priv, `invite-create|${HAUS}|${gruender.id}|${ts}`) }) });
    return (await res.json()).code;
  };
  const anfragen = async (who, code, extra = {}) => {
    const ts = Date.now();
    return fetch(`${BASE}/join-request`, { method: 'POST', headers: JSON_H, body: JSON.stringify({
      user_id: who.id, space_id: HAUS, gruender_id: gruender.id, timestamp: ts, user_public_key_jwk: who.jwk, ...extra,
      user_bundle: { publicKeyJwk: who.jwk, bundle: { v: 1, deviceId: who.id } }, ...(code ? { invite_code: code } : {}),
      signature: await sign(who.priv, `join-request|${who.id}|${HAUS}|${gruender.id}|${ts}`) }) });
  };
  const result = (id) => until(() => joinResults.some((m) => m.user_id === id), 3000).then(() => joinResults.find((m) => m.user_id === id));
  const guestCode = await einladen('guest');
  aufbau(typeof guestCode === 'string' && guestCode.length >= 6, 'a guest code of the founder');
  const neuLine = await mitgliedLeitung(neu);
  expect((await anfragen(neu, guestCode)).status === 200, 'setup: the request with the code is taken');
  expect(await until(() => joinAsks.some((m) => m.user_id === neu.id), 3000)
    && joinAsks.find((m) => m.user_id === neu.id).gruender_id === gruender.id && joinAsks.find((m) => m.user_id === neu.id).user_bundle?.publicKeyJwk?.x === neu.jwk.x,
    'no founder device online → the node gets it, addressee and bundle with it');
  wsClient.send({ type: 'node_join_respond', space_id: HAUS, user_id: neu.id });
  expect((await result(neu.id))?.ok === true, 'the node\'s answer is taken');
  const antwort = await until(() => neuLine.frames.some((f) => f.type === 'join_response'), 3000) && neuLine.frames.find((f) => f.type === 'join_response');
  expect(antwort?.action === 'approve' && antwort.gruender_id === gruender.id && antwort.node_id === K.node.id && antwort.node_grant?.node_id === K.node.id,
    'the asker hears the yes, the founder as addressee, the node and its grant with it');
  {
    const ts = Date.now();
    const mine = await (await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(neu.id)}`, { headers: {
      'x-aregoland-signature': await sign(neu.priv, `join-requests-mine|${neu.id}|${ts}`), 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(neu.jwk) } })).json();
    const w = (mine.responses ?? []).find((x) => x.space_id === HAUS);
    expect(w?.action === 'approve' && w.node_id === K.node.id && w.node_grant?.active === true, 'GET /join-requests/mine carries the node and its grant');
  }
  await mitgliedLeitung(neu2);
  expect((await anfragen(neu2, null, { node_sealed: [{ node_id: K.node.id, sealed: 'Tk9ERS1DT1BZ' }] })).status === 200, 'setup: a request without a code, a copy sealed for the node');
  expect(await until(() => joinAsks.some((m) => m.user_id === neu2.id), 3000)
    && joinAsks.find((m) => m.user_id === neu2.id).invite === false && joinAsks.find((m) => m.user_id === neu2.id).node_sealed === 'Tk9ERS1DT1BZ',
    '3h without a code → to the node too, marked for its admins, with its sealed copy');
  wsClient.send({ type: 'node_join_respond', space_id: HAUS, user_id: neu2.id });
  expect((await result(neu2.id))?.error === 'not_an_invite', '3h … the node\'s answer without the admin who decided is refused');
  joinResults.length = 0;
  wsClient.send({ type: 'node_join_respond', space_id: HAUS, user_id: neu2.id, action: 'reject', decided_by: mitglied.id });
  const abgelehnt = await result(neu2.id);
  expect(abgelehnt?.ok === true && abgelehnt.action === 'reject', '3h … with the deciding admin a rejection is taken');
  expect((await knotenListe(mitglied)).find((n) => n.id === K.node.id)?.grant?.node_id === K.node.id, '3h the node list carries the node\'s grant');
  joinResults.length = 0;
  const vorherAsks = joinAsks.length;
  const adminCode = await einladen('admin');
  expect((await anfragen(neu2, adminCode)).status === 200, 'setup: the same with an admin code');
  await pause(400);
  expect(joinAsks.length === vorherAsks, 'an admin code → not to the node (the role needs the founder\'s grant)');
  wsClient.send({ type: 'node_join_respond', space_id: HAUS, user_id: neu2.id });
  expect((await result(neu2.id))?.error === 'not_for_node', '… its answer refused too');

  const back = await mitgliedLeitung(gruender); // the founder is back
  joinResults.length = 0;
  const code2 = await einladen('guest');
  await mitgliedLeitung(neu3);
  expect((await anfragen(neu3, code2)).status === 200, 'setup: a request with a guest code');
  await pause(400);
  expect(joinAsks.length === vorherAsks, 'a founder device online → the request with a code goes to it, not to the node');
  wsClient.send({ type: 'node_join_respond', space_id: HAUS, user_id: neu3.id });
  expect((await result(neu3.id))?.error === 'founder_online', '… and the node\'s answer is refused');
  joinResults.length = 0;

  // A member relays the server's node frames into a house room the node is in.
  back.ws.send(JSON.stringify({ type: 'join', roomId: `space-mls:${HAUS}` }));
  await pause(300);
  back.ws.send(JSON.stringify({ type: 'node_join_respond_result', user_id: neu3.id, ok: true, room: `space-mls:${HAUS}` }));
  back.ws.send(JSON.stringify({ type: 'node_join_request', space_id: HAUS, user_id: neu3.id, gruender_id: gruender.id, room: `space-mls:${HAUS}` }));
  back.ws.send(JSON.stringify({ type: 'space_node_revoked', node_id: K.node.id, room: `space-mls:${HAUS}` }));
  back.ws.send(JSON.stringify({ algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'QUZURVI=', epoch: 4, senderRegistrationId: 1, senderDeviceId: gruender.id, room: `space-mls:${HAUS}` }));
  expect(await until(() => mlsFrames.some((f) => f.msg === 'QUZURVI='), 3000), 'setup: the room\'s traffic reaches the node');
  console.log('\n── 3i. the node as MLS committer (3510dd) ──');
  const frage = async (id) => { wsClient.send({ type: 'node_founder_online_ask', space_id: HAUS, ask_id: id }); await until(() => founderAnswers.some((a) => a.ask_id === id), 3000); return founderAnswers.find((a) => a.ask_id === id); };
  const a1 = await frage('q1');
  expect(a1?.online === true, '3i a founder device online → the node hears so');
  back.ws.send(JSON.stringify({ algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'Q09NTUlUMg==', epoch: 7, senderRegistrationId: 1, senderDeviceId: gruender.id, room: `space-mls:${HAUS}` }));
  await until(() => mlsFrames.some((f) => f.msg === 'Q09NTUlUMg=='), 3000);
  expect((await frage('q2'))?.mls_epoch === 7, '3i … with the newest commit epoch the room relayed');
  const zuschauer = await mitgliedLeitung(mitglied);
  zuschauer.ws.send(JSON.stringify({ type: 'join', roomId: `space-mls:${HAUS}` }));
  await pause(300);
  wsClient.send({ type: 'node_mls_broadcast', space_id: HAUS, message: { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'Tk9ERUNPTU1JVA==', epoch: 8, senderRegistrationId: 0, senderDeviceId: K.node.id } });
  expect(await until(() => zuschauer.frames.some((f) => f.msg === 'Tk9ERUNPTU1JVA==' && f.senderDeviceId === K.node.id && f.room === `space-mls:${HAUS}`), 3000),
    '3i the node\'s commit reaches a member\'s line in the room, the node as sender');
  expect((await frage('q3'))?.mls_epoch === 8, '3i … and counts as the room\'s newest epoch');
  wsClient.send({ type: 'node_mls_broadcast', space_id: HAUS, message: { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'RlJFTUQ=', epoch: 9, senderRegistrationId: 0, senderDeviceId: gruender.id } });
  await pause(400);
  expect(!zuschauer.frames.some((f) => f.msg === 'RlJFTUQ='), '3i a node commit naming someone else is not delivered');
  expect(revoked === 0 && joinResults.length === 0 && !joinAsks.some((m) => m.user_id === neu3.id),
    'a relayed `space_node_revoked`, `node_join_respond_result`, `node_join_request` never reach it');

  console.log('\n── 4. the house removes the node ──');
  const ts = Date.now();
  r = await fetch(`${BASE}/space-node/${K.node.id}`, {
    method: 'DELETE', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({ revoked_by: gruender.id, timestamp: ts, signature: await sign(gruender.priv, `revoke|${K.node.id}|${gruender.id}|${ts}`) }),
  });
  expect(r.status === 200, 'removed');
  expect(await until(() => revoked === 1), 'the node is told on its line');
  const count = (t) => store.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  expect(count('node_olm') === 0 && count('node_olm_sessions') === 0 && !existsSync(join(K.dir, 'identity.json')) && !!revokedMark(K.dir),
    '… and deletes every key: Olm account, sessions, its identity; the mark is set');
  const zeile = (await knotenListe(gruender, { includeRevoked: true })).find((n) => n.id === K.node.id);
  expect(zeile?.status === 'revoked' && !zeile.olm_bundle, 'the list shows it revoked, without a bundle');
  r = await senden(mitglied, M, K.node.id, keys, { kind: 'probe', n: 7 });
  expect(r.body.delivered === false, 'nothing is delivered any more');
  await pause(800);
  expect(logins === 1, 'the daemon does not log in again');
  store.close();
} catch (err) {
  fail++;
  console.error('✗ run aborted:', err);
} finally {
  try { wsClient?.stop(); } catch {}
  for (const ws of offen) { try { ws.close(); } catch {} }
  for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
