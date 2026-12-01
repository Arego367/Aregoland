// 5567 (card 6.73) — the house line address list on our server.
//
// A main node names its own door (`HOUSE_LINE_URL`, daemon/ws-client.js) at
// every `node_auth`, signed by its node key over
// `<node>:node-house-line:v1:<url>`. The server keeps it on the node's row
// (one per node, so a house with several nodes has a LIST) and hands the list
// out with the node list, the invitation and the directory entry. The node is
// the real daemon client (`createWsClient`), the server the real one.
//
//   1. the daemon's login carries the address; the server keeps it after the
//      node key's signature held
//   2. the node list (`GET /space-nodes`) carries it per node, the signature
//      holds against the node key over the daemon's string
//   3. the invitation (`GET /invite/<code>`, `houseLines`) and the directory
//      entry (`GET /spaces`, `house_lines`) carry the list
//   4. a signature over another address, an address with a path, no
//      address at all: nothing is kept, the old address goes
//
// Run: `node signaling-server/node-house-lines.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, signInviteCreate } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';
import { createWsClient, canonicalNodeHouseLineString } from '../daemon/ws-client.js';
import { importPrivateKey, signWithKey } from '../daemon/identity.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('node-house-lines.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '✓' : '✗'} ${label}`); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sign(priv, data) {
  const sig = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...JSON_H, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

const founder = await makeIdentity();
const reader = await makeIdentity();
const HOUSE = gebundeneHausKennung(founder.id, 'house-lines-5567');
const URL_A = 'wss://haus.example.org:8443';

// The node's key pair, as the daemon keeps it (identity.json: JWKs).
const nodePair = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const nodePrivJwk = await globalThis.crypto.subtle.exportKey('jwk', nodePair.privateKey);
const nodePubJwkFull = await globalThis.crypto.subtle.exportKey('jwk', nodePair.publicKey);
const nodePubJwk = { kty: 'EC', crv: 'P-256', x: nodePubJwkFull.x, y: nodePubJwkFull.y };

let child = null;
const childOutput = [];
const sockets = [];
let daemon = null;
let token = null;
try {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([founder, reader].map((i) => [i.id, 18]))),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(b.toString()));
  child.stderr.on('data', (b) => childOutput.push(b.toString()));
  const deadline = Date.now() + 8000;
  for (;;) {
    try { if ((await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
    if (Date.now() > deadline) throw new Error('server not ready');
    await sleep(100);
  }
  sockets.push(await online(TEST_PORT, founder));
  sockets.push(await online(TEST_PORT, reader, { onAuthOk: (m) => { token = m.session_token ?? null; } }));
  if (!token) throw new Error('no session_token from auth_ok');

  // ── the house, its node, its code, its directory entry ────────────────────
  {
    const timestamp = Date.now();
    const r = await post(`/spaces/${encodeURIComponent(HOUSE)}/subscription`, {
      gruender_id: founder.id, timestamp, gruender_public_key_jwk: founder.jwk,
      signature: await sign(founder.priv, `space-sub-init|${HOUSE}|${founder.id}|${timestamp}`),
    });
    ok(r.status === 200, `setup: the founder anchors the house (${r.status})`);
  }
  const pairToken = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  {
    const ts = Date.now();
    let r = await post('/space-node/announce', { token: pairToken, public_key: nodePubJwk, label: 'Knoten', signature: await sign(nodePair.privateKey, `announce|${pairToken}|${ts}`), timestamp: ts });
    ok(r.status === 200, `setup: the node announces (${r.status})`);
    const cts = Date.now();
    r = await post('/space-node/claim', { token: pairToken, space_id: HOUSE, scoped_rooms: [], label: 'Knoten', claimed_by: founder.id, signature: await sign(founder.priv, `claim|${pairToken}|${HOUSE}|${founder.id}|${cts}`), timestamp: cts }, { 'x-aregoland-id': founder.id });
    ok(r.status === 200, `setup: the founder claims it (${r.status})`);
  }
  const { node } = await (await confirmNodeClaim(BASE, { token: pairToken, spaceId: HOUSE, nodePrivateKey: nodePair.privateKey })).json();
  const NODE = node.id;
  ok((await post('/invite', await signInviteCreate(founder, HOUSE, { role: 'guest', code: 'HLN2C3', expiresAt: null, singleUse: false, sealed: 'enc:sc1:FEED', joinIdentity: 'displayName' }))).status === 200, 'setup: a code of the house');
  {
    const timestamp = Date.now();
    const r = await post('/spaces', {
      space_id: HOUSE, name: 'Haus Leitung', beschreibung: 'Smoke', sprache: 'de', tags: [], mitgliederzahl: 1, gruender_id: founder.id, fsk: 18,
      timestamp, gruender_public_key_jwk: founder.jwk, signature: await sign(founder.priv, `register-space|${HOUSE}|${founder.id}|${timestamp}`),
    });
    ok(r.status === 200 || r.status === 201, `setup: the house is in the directory (${r.status})`);
  }

  // ── what the three doors say ──────────────────────────────────────────────
  const nodeList = async () => {
    const ts = Date.now();
    const r = await fetch(`${BASE}/space-nodes?space_id=${encodeURIComponent(HOUSE)}`, { headers: {
      'x-aregoland-id': reader.id, 'x-aregoland-signature': await sign(reader.priv, `list-nodes|${HOUSE}|${reader.id}|${ts}`),
      'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(reader.jwk),
    } });
    return (await r.json()).nodes ?? [];
  };
  const lineOfNode = async () => (await nodeList()).find((n) => n.id === NODE)?.house_line ?? null;
  const inviteLines = async () => (await (await fetch(`${BASE}/invite/HLN2C3`, { headers: { 'x-session-token': token } })).json()).houseLines ?? null;
  const directoryLines = async () => {
    const d = await (await fetch(`${BASE}/spaces?q=${encodeURIComponent('Haus Leitung')}`, { headers: { 'x-session-token': token } })).json();
    return (d.spaces ?? []).find((s) => s.space_id === HOUSE)?.house_lines ?? null;
  };
  const waitLine = async (want) => {
    for (let i = 0; i < 50; i++) { const l = await lineOfNode(); if (want(l)) return l; await sleep(100); }
    return await lineOfNode();
  };
  const verifies = async (line) => {
    const key = await globalThis.crypto.subtle.importKey('jwk', nodePubJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return globalThis.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(line.sig, 'base64'), new TextEncoder().encode(canonicalNodeHouseLineString(NODE, line.url)));
  };

  ok(await lineOfNode() === null && await inviteLines() === null && await directoryLines() === null, '0 before the node logs in, no door names an address');

  console.log('1. the daemon names its address at login');
  let authed = false;
  daemon = createWsClient({
    wsUrl: `ws://127.0.0.1:${TEST_PORT}`, identity: { privateKeyJwk: nodePrivJwk, publicKeyJwk: nodePubJwk },
    pairing: { node_id: NODE, scoped_rooms: [] }, handlers: { dispatch: async () => {} }, log: () => {},
    houseLineUrl: URL_A, onAuthOk: async () => { authed = true; },
  });
  daemon.start();
  const line = await waitLine((l) => l?.url === URL_A);
  ok(authed, '1 the daemon is logged in');
  ok(line?.url === URL_A && typeof line.sig === 'string', `1 the node's row keeps the address (${JSON.stringify(line)})`);

  console.log('2. the node list carries it, signed by the node key');
  ok(line && await verifies(line), '2 the signature holds against the node key over <node>:node-house-line:v1:<url>');
  ok(line && !(await verifies({ ...line, url: 'wss://other.example.org:8443' })), '2 the same signature does not hold for another address');

  console.log('3. the invitation and the directory entry carry the list');
  const inv = await inviteLines();
  ok(Array.isArray(inv) && inv.length === 1 && inv[0].node_id === NODE && inv[0].url === URL_A && inv[0].sig === line?.sig, `3 the invitation (${JSON.stringify(inv)})`);
  const dir = await directoryLines();
  ok(Array.isArray(dir) && dir.length === 1 && dir[0].node_id === NODE && dir[0].url === URL_A && dir[0].sig === line?.sig, `3 the directory entry (${JSON.stringify(dir)})`);
  daemon.stop();
  daemon = null;

  console.log('4. what is not kept');
  const nodeKey = await importPrivateKey(nodePrivJwk);
  const loginWith = async (houseLine) => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
    await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
    const got = new Promise((r) => ws.on('message', (raw) => { try { const m = JSON.parse(raw.toString()); if (m.type === 'node_auth_ok' || m.type === 'node_auth_error') r(m.type); } catch {} }));
    const ts = Date.now();
    ws.send(JSON.stringify({ type: 'node_auth', node_id: NODE, timestamp: ts, signature: await signWithKey(nodeKey, `node-auth|${NODE}|${ts}`), kind: 'main', ...(houseLine ? { house_line: houseLine } : {}) }));
    const answer = await got;
    await sleep(300);
    try { ws.close(); } catch {}
    return answer;
  };
  ok(await loginWith({ url: URL_A, sig: await signWithKey(nodeKey, canonicalNodeHouseLineString(NODE, URL_A)) }) === 'node_auth_ok' && (await waitLine((l) => l?.url === URL_A))?.url === URL_A, 'setup: a hand-made login with a good address keeps it');
  ok(await loginWith({ url: 'wss://evil.example.org:8443', sig: line.sig }) === 'node_auth_ok' && await waitLine((l) => l === null) === null, '4 a signature over another address: nothing kept, the old one gone');
  await loginWith({ url: URL_A, sig: line.sig });
  ok((await waitLine((l) => l?.url === URL_A))?.url === URL_A, 'setup: the good address back');
  const withPath = 'wss://haus.example.org:8443/x';
  ok(await loginWith({ url: withPath, sig: await signWithKey(nodeKey, canonicalNodeHouseLineString(NODE, withPath)) }) === 'node_auth_ok' && await waitLine((l) => l === null) === null, '4 an address with a path: nothing kept');
  await loginWith({ url: URL_A, sig: line.sig });
  await waitLine((l) => l?.url === URL_A);
  ok(await loginWith(null) === 'node_auth_ok' && await waitLine((l) => l === null) === null, '4 a login naming no address takes it away');
  ok(await inviteLines() === null && await directoryLines() === null, '4 then the invitation and the directory name none');
} catch (err) {
  failed++;
  console.error('\n' + (err?.stack || err));
  console.error(childOutput.join('').slice(-3000));
} finally {
  try { daemon?.stop(); } catch {}
  for (const s of sockets) { try { s.close(); } catch {} }
  if (child) child.kill('SIGTERM');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}
console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
