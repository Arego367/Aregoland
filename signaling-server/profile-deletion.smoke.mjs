// 3301 (F7) — the deletion chain of an identity (separated profile).
//
//   1. Removing a main device from the account takes the profile rows it
//      carried on its install (carrier recorded at create and join; a carrier
//      proof not signed by the named device is not taken).
//   2. Deleting a profile ends it on every device: all rows, push tokens, anchor.
//   3. A line asking for a deleted profile is told `unknown_identity` (the app
//      drops its local half then).
//   4. The account deletion takes every profile.
//
// Run: node signaling-server/profile-deletion.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto as crypto } from 'crypto';
import Database from 'better-sqlite3';
import {
  makeIdentity, signEudiRegister, signIdentitySeparate, signAccountDelete, signFskSelfSet,
  signWsAuth, signIdentityLink, signIdentityUnlink, lineProof,
} from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('profile-deletion-smoke.db');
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


async function carrierProof(carrier, newId, hash, root, timestamp) {
  const data = carrier.id + 'identity_profile_carrier' + newId + hash + root + timestamp;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, carrier.priv, new TextEncoder().encode(data));
  return { device_id: carrier.id, public_key_jwk: carrier.jwk, signature: Buffer.from(sig).toString('base64') };
}
async function joinProfile(device, hash, root, voucher, carrier) {
  const body = await signIdentityLink(device, hash, { profile_root: root });
  body.profile_proof = await profileProof(voucher, device.id, hash, root, body.timestamp);
  if (carrier) body.carrier_proof = await carrierProof(carrier, device.id, hash, root, body.timestamp);
  return post('/identity/link', body);
}
const rowOf = (id) => withDb((s) => s.prepare(`SELECT profile_root, carrier_device_id FROM eudi_identity_link WHERE device_id = ?`).get(id)) ?? null;
const pushOf = (id) => withDb((s) => s.prepare(`SELECT COUNT(*) AS n FROM push_tokens WHERE device_id = ?`).get(id)).n;
const tomb = (id) => !!withDb((s) => s.prepare(`SELECT 1 FROM deleted_device_ids WHERE device_id = ?`).get(id));

let failed = false;
try {
  startServer();
  await waitForReady();
  const HASH = 'eudi-hash-3301-del';
  const K = await makeIdentity();   // main, phone 1
  const M2 = await makeIdentity();  // main, phone 2
  const P = await makeIdentity();   // profile P on phone 1
  const P2 = await makeIdentity();  // profile P on phone 2
  const Q = await makeIdentity();   // profile Q on phone 1
  const Q2 = await makeIdentity();  // profile Q on phone 2
  assertEq((await post('/eudi/register', await signEudiRegister(K, HASH))).status, 200, 'setup: K registers');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(K, 12))).status, 200, 'setup: K at 12');
  assertEq((await post('/identity/link', await signIdentityLink(M2, HASH))).status, 200, 'setup: phone 2 joins the account');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', P))).status, 200, 'setup: profile P');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', Q))).status, 200, 'setup: profile Q');
  assertEq(rowOf(P.id)?.carrier_device_id, K.id, 'setup: create records the main device as carrier');
  assertEq((await joinProfile(P2, HASH, P.id, P, M2)).status, 200, 'setup: P onto phone 2 (carried by M2)');
  assertEq((await joinProfile(Q2, HASH, Q.id, Q, M2)).status, 200, 'setup: Q onto phone 2 (carried by M2)');
  assertEq(rowOf(P2.id)?.carrier_device_id, M2.id, 'setup: the join records phone 2 as carrier');
  const forged = await (async () => {
    const X = await makeIdentity();
    const body = await signIdentityLink(X, HASH, { profile_root: P.id });
    body.profile_proof = await profileProof(P, X.id, HASH, P.id, body.timestamp);
    body.carrier_proof = { ...(await carrierProof(M2, X.id, HASH, P.id, body.timestamp)), device_id: K.id };
    await post('/identity/link', body);
    return rowOf(X.id);
  })();
  assertEq(forged?.carrier_device_id ?? null, null, 'setup: a carrier proof not signed by the named device is not taken');

  console.log('--- 1: removing phone 2 takes the profile rows on it ---');
  const un = await post('/identity/unlink', await signIdentityUnlink(K, HASH, M2.id, { public_key_jwk: K.jwk }));
  assertEq(un.status, 200, '1 phone 2 removed');
  assertEq(rowOf(P2.id), null, '1 P on phone 2 went with it');
  assertEq(rowOf(Q2.id), null, '1 Q on phone 2 went with it');
  assertEq(tomb(P2.id), true, '1 purged (tombstone)');
  assertEq(rowOf(P.id)?.profile_root, P.id, '1 P on phone 1 stays');

  console.log('--- 2: deleting a profile from the main device ends it on every device ---');
  const P3 = await makeIdentity();
  assertEq((await joinProfile(P3, HASH, P.id, P, null)).status, 200, 'setup: a further device of P');
  withDb((s) => s.prepare(`INSERT OR REPLACE INTO push_tokens (device_id, token, provider, updated_at) VALUES (?, 'tok-p3', 'fcm', ?)`).run(P3.id, Date.now()));
  const del = await post('/identity/unlink', await signIdentityUnlink(K, HASH, P.id, { public_key_jwk: K.jwk }));
  assertEq(del.json?.purged_count, 3, '2 every device of P purged (P, P3 and the one joined in setup)');
  assertEq(rowOf(P3.id), null, '2 the further device of P is gone');
  assertEq(pushOf(P3.id), 0, '2 its push token is gone');
  assertEq(withDb((s) => s.prepare(`SELECT COUNT(*) AS n FROM al_id_profile_anchor WHERE profile_root = ?`).get(P.id)).n, 0, '2 P\'s anchor is gone');
  assertEq(!!rowOf(K.id), true, '2 the account stays');

  console.log('--- 3: the line answers apart ---');
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch {} });
  ws.send(JSON.stringify({ type: 'auth', deviceId: K.id, publicKeyJwk: K.jwk, hideOnlineStatus: true, ...(await signWsAuth(K, ws)) }));
  await new Promise((r) => setTimeout(r, 400));
  ws.send(JSON.stringify({ type: 'auth_identity', ...(await lineProof(ws, P, 'auth-identity')) }));
  await new Promise((r) => setTimeout(r, 500));
  assertEq(frames.find((f) => f.type === 'auth_identity_error')?.error, 'unknown_identity', '3 a deleted profile is answered unknown_identity');
  try { ws.close(); } catch {}

  console.log('--- 4: the account deletion takes every profile ---');
  assertEq((await post('/account/delete', await signAccountDelete(K, { public_key_jwk: K.jwk }))).status, 200, '4 account deleted');
  assertEq(rowOf(Q.id), null, '4 Q went with the account');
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
