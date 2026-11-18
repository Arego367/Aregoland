// 3274 — a separated profile is the same PERSON as its account.
//
// D1: `POST /account/delete` from a separated profile deleted the WHOLE account
//     (every row under the eudi_hash, the main account and all profiles). Now
//     it deletes only that profile; the whole account goes only from a main row.
// D2: a separated profile carried neither the account's age level nor its
//     guardians — it started at FSK 0 with no guardian, outside every child
//     protection. Now it reads both through the eudi_hash, gets them copied on
//     create, and every later write reaches it too.
//
// Setup: guardian V (online), child account K (eudi register) linked to V, K
// self-sets 18 (a self-declaration does not detach the guardian — the one way
// to a guarded account above the creation gate; since 3301 `account:identity-create` = 12).
//   1. K creates profiles S1, S2 → both rows carry V, level 18, self-chosen.
//   2. At 12+ the guardian gets no `child_linked` about a profile (3023).
//   3. K self-sets 14 → S1/S2 follow; S1 self-sets 16 → K follows (one level).
//   4. V unlinks K → the guardian is gone on S1/S2 too.
//   5. Start-up pass: a profile row that ran apart is aligned again (restart).
//   5b. 3274c: K deletes profile S3 from the main profile (`/identity/unlink`,
//       „Profil löschen") → S3 is purged whole: rows, AL-ID, tombstone; a
//       retry answers `target_not_linked`.
//   6. D1: S1 deletes → only S1 (scope 'profile'); K and S2 stay.
//   7. D1: K deletes → K and S2 gone (scope 'account').
//
// Not reachable here: the guardian notice on create UNDER 12 — creating needs
// 18, so the account is never under 12 at that moment while the gate stands.
//
// Run: node signaling-server/separated-profile-person.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import {
  makeIdentity, signEudiRegister, signChildLink, signChildUnlink, signIdentitySeparate,
  signAccountDelete, signFskSelfSet, signWsAuth, signIdentityUnlink,
} from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('separated-profile-person-smoke.db');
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
function row(deviceId) {
  return withDb((s) => s.prepare(
    `SELECT guardian_1, guardian_2, fsk_stufe, fsk_self_chosen FROM user_auth WHERE device_id = ?`
  ).get(deviceId)) ?? null;
}
function linked(deviceId) {
  return !!withDb((s) => s.prepare(`SELECT 1 FROM eudi_identity_link WHERE device_id = ?`).get(deviceId));
}
function tombstoned(deviceId) {
  return !!withDb((s) => s.prepare(`SELECT 1 FROM deleted_device_ids WHERE device_id = ?`).get(deviceId));
}

class Device {
  constructor(ident) { this.ident = ident; this.id = ident.id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    const auth = await signWsAuth(this.ident, this.ws);
    this.ws.send(JSON.stringify({ type: 'auth', deviceId: this.id, publicKeyJwk: this.ident.jwk, fsk_stufe: fsk, ...auth }));
    await new Promise((r) => setTimeout(r, 250));
    return this;
  }
  disconnect() { try { this.ws?.close(); } catch {} this.ws = null; }
}

let failed = false;
let devV = null;
try {
  startServer();
  await waitForReady();
  console.log('server ready');

  const HASH = 'eudi-hash-3274-person';
  const V = await makeIdentity();
  const K = await makeIdentity();
  const S1 = await makeIdentity();
  const S2 = await makeIdentity();
  const S3 = await makeIdentity();

  devV = await new Device(V).connect(18);
  assertEq((await post('/eudi/register', await signEudiRegister(K, HASH))).status, 200, 'setup: K registers the anchor');
  const devK = await new Device(K).connect(0);
  devK.disconnect();
  assertEq((await post('/child-link', await signChildLink(K, V))).status, 200, 'setup: K linked to guardian V');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(K, 18))).status, 200, 'setup: K self-sets 18');
  assertEq(row(K.id)?.guardian_1, V.id, 'setup: guardian stays on a self-chosen 18');

  console.log('--- 1/2: create copies guardians and level ---');
  devV.events.length = 0;
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', S1, { device_name: 'S1' }))).status, 200, '1 S1 created');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', S2, { device_name: 'S2' }))).status, 200, '1 S2 created');
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', S3, { device_name: 'S3' }))).status, 200, '1 S3 created');
  assertEq(row(S1.id)?.guardian_1, V.id, '1 S1 carries the guardian');
  assertEq(row(S1.id)?.fsk_stufe, 18, '1 S1 carries the account level');
  assertEq(row(S1.id)?.fsk_self_chosen, 1, '1 S1 level is marked self-chosen like the account');
  assertEq(row(S2.id)?.guardian_1, V.id, '1 S2 carries the guardian');
  await new Promise((r) => setTimeout(r, 300));
  assertEq(devV.events.filter((e) => e.type === 'child_linked').length, 0, '2 from 12 the guardian is not told (3023)');

  console.log('--- 3: the level is one, from either side ---');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(K, 14))).status, 200, '3 K self-sets 14');
  assertEq(row(S1.id)?.fsk_stufe, 14, '3 S1 follows down to 14');
  assertEq(row(S2.id)?.fsk_stufe, 14, '3 S2 follows down to 14');
  assertEq((await post('/fsk/self-set', await signFskSelfSet(S1, 16))).status, 200, '3 S1 self-sets 16 inside the profile');
  assertEq(row(K.id)?.fsk_stufe, 16, '3 the account follows the profile to 16');
  assertEq(row(S2.id)?.fsk_stufe, 16, '3 the other profile follows to 16');

  console.log('--- 4: unlinking the guardian reaches the profiles ---');
  assertEq((await post('/child-unlink', await signChildUnlink(V, K.id))).status, 200, '4 V unlinks K');
  assertEq(row(K.id)?.guardian_1 ?? null, null, '4 K has no guardian');
  assertEq(row(S1.id)?.guardian_1 ?? null, null, '4 S1 has no guardian');
  assertEq(row(S2.id)?.guardian_1 ?? null, null, '4 S2 has no guardian');

  console.log('--- 5: start-up pass aligns a profile row that ran apart ---');
  devV.disconnect(); devV = null;
  await stopServer();
  withDb((s) => s.prepare(`UPDATE user_auth SET fsk_stufe = 0, guardian_1 = ? WHERE device_id = ?`).run(V.id, S2.id));
  startServer();
  await waitForReady();
  assertEq(row(S2.id)?.fsk_stufe, 16, '5 S2 back on the account level');
  assertEq(row(S2.id)?.guardian_1 ?? null, null, '5 S2 drops a guardian the account does not have');

  console.log('--- 5b: deleting a profile from the main profile purges it whole ---');
  const devS3 = await new Device(S3).connect(0);
  devS3.disconnect();
  const alIdOf = (id) => withDb((s) => s.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(id))?.al_id ?? null;
  assertEq(typeof alIdOf(S3.id), 'string', '5b setup: S3 holds an AL-ID after its login');
  const un = await post('/identity/unlink', await signIdentityUnlink(K, HASH, S3.id, { public_key_jwk: K.jwk }));
  assertEq(un.status, 200, '5b unlink of S3 accepted');
  assertEq(un.json?.purged, true, '5b S3 purged');
  assertEq(tombstoned(S3.id), true, '5b S3 tombstoned');
  assertEq(linked(S3.id), false, '5b S3 link row gone');
  assertEq(row(S3.id), null, '5b S3 user_auth row gone');
  assertEq(alIdOf(S3.id), null, '5b S3 AL-ID freed');
  assertEq(linked(K.id) && !tombstoned(K.id), true, '5b the main account stays');
  const again = await post('/identity/unlink', await signIdentityUnlink(K, HASH, S3.id, { public_key_jwk: K.jwk }));
  assertEq(again.json?.error, 'target_not_linked', '5b a retry answers target_not_linked');

  console.log('--- 6: D1 — deleting from a profile deletes only the profile ---');
  const d1 = await post('/account/delete', await signAccountDelete(S1, { public_key_jwk: S1.jwk }));
  assertEq(d1.status, 200, '6 S1 delete accepted');
  assertEq(d1.json?.scope, 'profile', '6 scope is the profile');
  assertEq(d1.json?.deleted_count, 1, '6 one id deleted');
  assertEq(tombstoned(S1.id), true, '6 S1 is gone');
  assertEq(linked(S1.id), false, '6 S1 link row is gone');
  assertEq(tombstoned(K.id), false, '6 the main account stays');
  assertEq(linked(K.id), true, '6 the main account stays linked');
  assertEq(linked(S2.id), true, '6 the other profile stays');

  console.log('--- 7: from the main row the whole account goes, profiles included ---');
  const d2 = await post('/account/delete', await signAccountDelete(K, { public_key_jwk: K.jwk }));
  assertEq(d2.status, 200, '7 K delete accepted');
  assertEq(d2.json?.scope, 'account', '7 scope is the account');
  assertEq(tombstoned(K.id), true, '7 K is gone');
  assertEq(tombstoned(S2.id), true, '7 S2 went with the account');
} catch (e) {
  failed = true;
  console.error(e.message);
  console.error('--- server output ---');
  for (const [k, t] of childOutput.slice(-40)) console.error(k, t.trimEnd());
} finally {
  devV?.disconnect();
  await stopServer();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
console.log(failed ? 'FAILED' : 'PASSED');
process.exit(failed ? 1 : 0);
