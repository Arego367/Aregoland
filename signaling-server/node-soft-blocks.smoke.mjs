// 5686a (card 6.73, 6.65) — our server hands the house's blocks to its node.
//
// The node's house line carries posts, the house sync and call joins without
// our server; the posting and call blocks live in our server's table only. A
// main node for the whole house gets the house's active blocks as
// `node_soft_blocks` (server.js `sendSoftBlocksToNodes`): the whole list at
// its login and again after every set or lift. The node is the real daemon
// client (`createWsClient`), the server the real one.
//
//   1. at login: the house's active blocks, both scopes, with the sealed
//      reason, never who set them
//   2. a block set while the node is on: a new list with it
//   3. a block lifted: a new list without it
//   4. another house's block is not in the list
//
// Run: `node signaling-server/node-soft-blocks.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';
import { createWsClient } from '../daemon/ws-client.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('node-soft-blocks.db');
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
async function anchor(founder, house) {
  const timestamp = Date.now();
  return post(`/spaces/${encodeURIComponent(house)}/subscription`, {
    gruender_id: founder.id, timestamp, gruender_public_key_jwk: founder.jwk,
    signature: await sign(founder.priv, `space-sub-init|${house}|${founder.id}|${timestamp}`),
  });
}
async function setBlock(caller, house, targetId, scope, sealed = '') {
  const ts = Date.now();
  const signature = await sign(caller.priv, `soft-block-set:v3|${caller.id}|${targetId}|${scope}|${house}|3|${sealed}|${ts}`);
  return post('/soft-block', {
    device_id: targetId, scope, scope_target: house, reason_sealed: sealed, duration_days: 3,
    set_by: caller.id, signature, timestamp: ts, set_by_public_key_jwk: caller.jwk,
  }, { 'x-aregoland-id': caller.id });
}
async function revokeBlock(caller, id) {
  const ts = Date.now();
  const signature = await sign(caller.priv, `soft-block-revoke|${caller.id}|${id}|${ts}`);
  return post(`/soft-block/${encodeURIComponent(id)}/revoke`, { revoked_by: caller.id, signature, timestamp: ts, revoked_by_public_key_jwk: caller.jwk }, { 'x-aregoland-id': caller.id });
}

const founder = await makeIdentity();
const anna = await makeIdentity();
const ben = await makeIdentity();
const carl = await makeIdentity();
const otherFounder = await makeIdentity();
const HOUSE = gebundeneHausKennung(founder.id, 'node-soft-blocks-5686');
const OTHER = gebundeneHausKennung(otherFounder.id, 'node-soft-blocks-5686-other');
const SEALED = 'enc:pw1:c2VhbGVk';

const nodePair = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const nodePrivJwk = await globalThis.crypto.subtle.exportKey('jwk', nodePair.privateKey);
const nodePubJwkFull = await globalThis.crypto.subtle.exportKey('jwk', nodePair.publicKey);
const nodePubJwk = { kty: 'EC', crv: 'P-256', x: nodePubJwkFull.x, y: nodePubJwkFull.y };

let child = null;
const childOutput = [];
const sockets = [];
let daemon = null;
try {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([founder, anna, ben, carl, otherFounder].map((i) => [i.id, 18]))),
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
  for (const w of [founder, anna, ben, carl, otherFounder]) sockets.push(await online(TEST_PORT, w));
  ok((await anchor(founder, HOUSE)).status === 200, 'setup: the founder anchors the house');
  ok((await anchor(otherFounder, OTHER)).status === 200, 'setup: another founder anchors another house');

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

  // Blocks before the node logs in.
  const annaPost = await setBlock(founder, HOUSE, anna.id, 'space-post', SEALED);
  ok(annaPost.status === 200, `setup: anna's posting block (${annaPost.status})`);
  ok((await setBlock(founder, HOUSE, ben.id, 'space-call')).status === 200, 'setup: ben\'s call block');
  ok((await setBlock(otherFounder, OTHER, carl.id, 'space-post')).status === 200, 'setup: carl\'s block in another house');

  const lists = [];
  daemon = createWsClient({
    wsUrl: `ws://127.0.0.1:${TEST_PORT}`, identity: { privateKeyJwk: nodePrivJwk, publicKeyJwk: nodePubJwk },
    pairing: { node_id: node.id, scoped_rooms: [] },
    handlers: { dispatch: async (msg) => { if (msg?.type === 'node_soft_blocks') lists.push(msg); return true; } },
    log: () => {}, kind: 'main',
  });
  daemon.start();
  const waitList = async (n) => { for (let i = 0; i < 80 && lists.length < n; i++) await sleep(100); return lists[n - 1] ?? null; };
  const find = (l, id, scope) => (l?.blocks ?? []).find((b) => b.device_id === id && b.scope === scope);

  console.log('1. at login');
  const first = await waitList(1);
  ok(first?.space_id === HOUSE && Array.isArray(first.blocks), 'the node gets its house\'s list at login');
  const a = find(first, anna.id, 'space-post');
  ok(!!a && a.reason_sealed === SEALED && Date.parse(a.expires_at) > Date.now(), 'anna\'s posting block, until when, its reason sealed');
  ok(!!find(first, ben.id, 'space-call'), 'ben\'s call block');
  ok((first?.blocks ?? []).every((b) => !('set_by' in b) && !('id' in b)), 'never who set it');
  console.log('4. another house');
  ok(!(first?.blocks ?? []).some((b) => b.device_id === carl.id), 'another house\'s block is not in the list');

  console.log('2. a block set while the node is on');
  ok((await setBlock(founder, HOUSE, carl.id, 'space-post')).status === 200, 'setup: carl\'s posting block in this house');
  const second = await waitList(2);
  ok(!!find(second, carl.id, 'space-post') && !!find(second, anna.id, 'space-post') && second.blocks.length === 3, 'a new whole list with it');

  console.log('3. a block lifted');
  const lifted = await revokeBlock(founder, annaPost.json?.block?.id);
  ok(lifted.status === 200, `setup: anna's block lifted (${lifted.status})`);
  const third = await waitList(3);
  ok(!!third && !find(third, anna.id, 'space-post') && third.blocks.length === 2, 'a new list without it');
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
