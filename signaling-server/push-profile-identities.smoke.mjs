// 3301 (F5) — one install's push channel serves the person's identities on it.
//
//   1. A registration with proofs of the other identities on the install
//      (separated profiles) keeps the channel for all of them.
//   2. Only identities of the same EUDI anchor with a valid own signature over
//      THIS registration are taken; a missing proof drops that identity.
//   3. The active profile may register for the main identity as well.
//   4. Another account registering the same token still takes it alone (876).
//
// Run: node signaling-server/push-profile-identities.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto as crypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, signEudiRegister, signIdentitySeparate, signFskSelfSet } from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('push-profile-identities-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let child = null;
let childExit = null;
const childOutput = [];
function startServer() {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
async function stopServer() {
  if (!child || childExit) return;
  const exited = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
  if (!childExit) { child.kill('SIGKILL'); await exited; }
}
async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
const alIdOf = (id) => withDb((s) => s.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(id))?.al_id ?? null;
const anchorOf = (root) => withDb((s) => s.prepare(`SELECT al_id, eudi_hash FROM al_id_profile_anchor WHERE profile_root = ?`).get(root)) ?? null;
const rootOf = (id) => withDb((s) => s.prepare(`SELECT profile_root FROM eudi_identity_link WHERE device_id = ?`).get(id))?.profile_root ?? null;

async function login(ident, fsk = 0) {
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const auth = await signWsAuth(ident, ws);
  ws.send(JSON.stringify({ type: 'auth', deviceId: ident.id, publicKeyJwk: ident.jwk, fsk_stufe: fsk, ...auth }));
  await new Promise((r) => setTimeout(r, 250));
  try { ws.close(); } catch {}
}
async function profileProof(voucher, newId, hash, root, timestamp) {
  const data = voucher.id + 'identity_link_profile' + newId + hash + root + timestamp;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, voucher.priv, new TextEncoder().encode(data));
  return { device_id: voucher.id, public_key_jwk: voucher.jwk, signature: Buffer.from(sig).toString('base64') };
}
async function linkIntoProfile(device, hash, root, voucher) {
  const body = await signIdentityLink(device, hash, { profile_root: root });
  if (voucher) body.profile_proof = await profileProof(voucher, device.id, hash, root, body.timestamp);
  return post('/identity/link', body);
}
const ids = (rows) => (rows ?? []).map((r) => r.device_id).sort().join(',');


const v2 = (route, fields) => `aregoland/${route}/v2|${fields.map(String).join('|')}`;
async function sign(ident, data) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function register(caller, token, others = [], { tamper = null } = {}) {
  const timestamp = new Date().toISOString();
  const provider = 'fcm';
  const identities = [];
  for (const o of others) {
    const signedFor = tamper === o ? 'other-token' : token;
    identities.push({ device_id: o.id, public_key_jwk: o.jwk,
      signature: await sign(o, v2('push-register-identity', [o.id, caller.id, provider, timestamp, signedFor])) });
  }
  return post('/push/register', {
    device_id: caller.id, token, provider, timestamp, public_key_jwk: caller.jwk, sig_v: 2,
    signature: await sign(caller, v2('push-register', [caller.id, provider, timestamp, token])),
    ...(identities.length ? { identities } : {}),
  });
}
const holders = (token) => withDb((s) => s.prepare(`SELECT device_id FROM push_tokens WHERE token = ?`).all(token)).map((r) => r.device_id).sort().join(',');
const sorted = (...ids) => ids.slice().sort().join(',');

let failed = false;
try {
  startServer();
  await waitForReady();
  const HASH = 'eudi-hash-3301-push';
  const K = await makeIdentity();
  const P1 = await makeIdentity();
  const P2 = await makeIdentity();
  const F = await makeIdentity();
  const FP = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(K, HASH))).status, 200, 'setup: K registers');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(K, 12))).status, 200, 'setup: K at 12');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', P1))).status, 200, 'setup: profile P1');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', P2))).status, 200, 'setup: profile P2');
  assertEq((await post('/eudi/register', await signEudiRegister(F, 'eudi-hash-3301-push-other'))).status, 200, 'setup: a stranger F');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(F, 12))).status, 200, 'setup: F at 12');
  assertEq((await post('/identity/separate', await signIdentitySeparate(F, 'eudi-hash-3301-push-other', 'create', FP))).status, 200, 'setup: F has a profile');

  console.log('--- 1: one install, three identities ---');
  const TOKEN = 'fcm-token-3301-install';
  assertEq((await register(K, TOKEN, [P1, P2])).status, 200, '1 K registers with P1 and P2');
  assertEq(holders(TOKEN), sorted(K.id, P1.id, P2.id), '1 the channel serves all three');

  console.log('--- 2: only proven identities of the same person ---');
  assertEq((await register(K, TOKEN, [P1, P2, FP])).status, 200, '2 a stranger\'s profile in the list');
  assertEq(holders(TOKEN), sorted(K.id, P1.id, P2.id), '2 the stranger\'s profile is not taken');
  assertEq((await register(K, TOKEN, [P1, P2], { tamper: P2 })).status, 200, '2 P2 signed another token');
  assertEq(holders(TOKEN), sorted(K.id, P1.id), '2 P2 without a valid proof loses the channel');

  console.log('--- 3: the active profile registers, the main identity shares ---');
  assertEq((await register(P1, TOKEN, [K, P2])).status, 200, '3 P1 registers with K and P2');
  assertEq(holders(TOKEN), sorted(K.id, P1.id, P2.id), '3 all three again');

  console.log('--- 4: a reset install drops every old claim (876) ---');
  assertEq((await register(F, TOKEN)).status, 200, '4 another account registers the same token');
  assertEq(holders(TOKEN), F.id, '4 only the new account holds it');
} catch (e) {
  failed = true;
  console.error(e.message);
  for (const [k, t] of childOutput.slice(-30)) console.error(k, t.trimEnd());
} finally {
  await stopServer();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
console.log(failed ? 'FAILED' : 'PASSED');
process.exit(failed ? 1 : 0);
