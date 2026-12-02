// 3301 (F2) — a separated profile is a cluster of its own, with its own AL-ID anchor.
//
//   1. The creation gate is `account:identity-create` at FSK 12: refused at 6,
//      accepted at 12; the new row is the root of its profile.
//   2. The profile's first login draws its AL-ID and sets `al_id_profile_anchor`;
//      it is not the account's.
//   3. A second device joins the profile only with a proof from a device of
//      that profile — not without, not with the main account's signature — and
//      inherits the profile's AL-ID, never a fresh one.
//   4. The device list is cut per cluster: the main device sees no profile
//      device, a profile device sees its profile and nothing of the account.
//   5. An AL-ID change from one profile device swings the profile anchor and
//      every device of the profile, not the account; the 24-h cooldown holds
//      per profile; the account cannot wish the profile's AL-ID (taken).
//   6. Start-up: a separated row from before 3301 gets its root and an anchor
//      from the AL-ID it carries — nothing changes for it.
//   7. Deleting from inside a profile ends the whole profile and its anchor;
//      the account deletion takes every profile anchor of the person.
//
// Run: node signaling-server/profile-cluster.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto as crypto } from 'crypto';
import Database from 'better-sqlite3';
import {
  makeIdentity, signEudiRegister, signIdentitySeparate, signAccountDelete, signFskSelfSet,
  signWsAuth, signIdentityLink, signIdentityList, signAlIdChange, signAlIdWish,
} from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('profile-cluster-smoke.db');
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

let failed = false;
try {
  startServer();
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-3301-profile';
  const K = await makeIdentity();
  const S1 = await makeIdentity();
  const S2 = await makeIdentity();
  const D2 = await makeIdentity();
  const X = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(K, HASH))).status, 200, 'setup: K registers the anchor');
  await login(K);

  console.log('--- 1: the gate is account:identity-create at 12 ---');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(K, 0))).status, 400, 'setup: K stays at its start 0 (0 is no own choice since 5685)');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', S1))).status, 403, '1 refused at 0');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(K, 12))).status, 200, 'setup: K at 12');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', S1))).status, 200, '1 accepted at 12');
  assertEq(rootOf(S1.id), S1.id, '1 the new row is the root of its profile');

  console.log('--- 2: the profile draws its own AL-ID at its anchor ---');
  await login(S1);
  const pAl = alIdOf(S1.id);
  assertEq(typeof pAl === 'string' && pAl !== alIdOf(K.id), true, '2 S1 has an AL-ID of its own');
  assertEq(anchorOf(S1.id)?.al_id, pAl, '2 the profile anchor holds it');
  assertEq(anchorOf(S1.id)?.eudi_hash, HASH, '2 the anchor knows its account (for deletion)');

  console.log('--- 3: a second device joins only with the profile\'s proof ---');
  assertEq((await linkIntoProfile(D2, HASH, S1.id, null)).json?.error, 'profile_proof_required', '3 no proof → refused');
  assertEq((await linkIntoProfile(D2, HASH, S1.id, K)).json?.error, 'profile_proof_required', '3 the main account cannot vouch');
  assertEq((await linkIntoProfile(D2, HASH, 'not-a-root', S1)).json?.error, 'profile_proof_required', '3 a proof for another root → refused');
  const joined = await linkIntoProfile(D2, HASH, S1.id, S1);
  assertEq(joined.status, 200, '3 S1 vouches → D2 joins');
  assertEq(joined.json?.al_id, pAl, '3 D2 inherits the profile AL-ID');
  assertEq(alIdOf(D2.id), pAl, '3 D2 registry row carries it');
  assertEq(rootOf(D2.id), S1.id, '3 D2 stands under the profile root');
  assertEq(ids(joined.json?.linked_identities), [S1.id, D2.id].sort().join(','), '3 the answer lists the profile cluster');

  console.log('--- 4: the device list is cut per cluster ---');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', S2))).status, 200, 'setup: a second profile S2');
  const listK = await post('/identity/list', await signIdentityList(K, HASH));
  assertEq(ids(listK.json?.linked_identities), K.id, '4 the main device sees only the account');
  const listD2 = await post('/identity/list', await signIdentityList(D2, HASH));
  assertEq(ids(listD2.json?.linked_identities), [S1.id, D2.id].sort().join(','), '4 a profile device sees its profile, not S2, not K');

  console.log('--- 5: an AL-ID change swings the whole profile, nothing else ---');
  const kAl = alIdOf(K.id);
  const ch = await post('/identity/change-al-id', await signAlIdChange(D2));
  assertEq(ch.status, 200, '5 change from D2 accepted');
  const newAl = ch.json?.al_id ?? ch.json?.alId;
  assertEq(typeof newAl === 'string' && newAl !== pAl, true, '5 a new AL-ID');
  assertEq(anchorOf(S1.id)?.al_id, newAl, '5 the profile anchor swung');
  assertEq(alIdOf(S1.id), newAl, '5 S1 follows');
  assertEq(alIdOf(D2.id), newAl, '5 D2 follows');
  assertEq(alIdOf(K.id), kAl, '5 the account keeps its AL-ID');
  assertEq((await post('/identity/change-al-id', await signAlIdChange(S1))).status, 429, '5 the cooldown holds for the profile');
  assertEq((await post('/identity/change-al-id', await signAlIdChange(K))).status, 200, '5 the account has its own cooldown');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(K, 18))).status, 200, 'setup: K at 18 (wish)');
  withDb((s) => s.prepare(`UPDATE al_id_account_anchor SET changed_at = NULL WHERE eudi_hash = ?`).run(HASH));
  const wish = await post('/identity/wish-al-id', await signAlIdWish(K, newAl));
  assertEq(wish.json?.error, 'taken', '5 the account cannot wish the profile AL-ID');

  console.log('--- 6: start-up gives an old separated row its root and anchor ---');
  await stopServer();
  withDb((s) => {
    const now = new Date().toISOString();
    s.prepare(`INSERT INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at, eudi_verified)
               VALUES (?, ?, 1, ?, ?, 1)`).run(HASH, X.id, now, now);
    s.prepare(`INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, 'AL-OLDPROF', 'person', 0, ?)`).run(X.id, now);
  });
  startServer();
  await waitForReady();
  assertEq(rootOf(X.id), X.id, '6 the old row is its own root');
  assertEq(anchorOf(X.id)?.al_id, 'AL-OLDPROF', '6 its anchor holds the AL-ID it carried');
  assertEq(alIdOf(X.id), 'AL-OLDPROF', '6 nothing changed for it');

  console.log('--- 7: the anchor goes with the profile ---');
  // 3301 (F7): deleting from inside a profile ends the WHOLE profile.
  const delP = await post('/account/delete', await signAccountDelete(D2, { public_key_jwk: D2.jwk }));
  assertEq(delP.status, 200, '7 deleted from D2');
  assertEq(delP.json?.deleted_count, 2, '7 both devices of the profile went');
  assertEq(rootOf(S1.id), null, '7 S1 went with it');
  assertEq(anchorOf(S1.id), null, '7 the anchor goes with the last device');
  await login(S2);
  assertEq(!!anchorOf(S2.id), true, 'setup: S2 has an anchor');
  assertEq((await post('/account/delete', await signAccountDelete(K, { public_key_jwk: K.jwk }))).status, 200, '7 the account is deleted');
  assertEq(withDb((s) => s.prepare(`SELECT COUNT(*) AS n FROM al_id_profile_anchor WHERE eudi_hash = ?`).get(HASH)).n, 0, '7 no profile anchor of the person is left');
} catch (e) {
  failed = true;
  console.error(e.message);
  console.error('--- server output ---');
  for (const [k, t] of childOutput.slice(-40)) console.error(k, t.trimEnd());
} finally {
  await stopServer();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
console.log(failed ? 'FAILED' : 'PASSED');
process.exit(failed ? 1 : 0);
