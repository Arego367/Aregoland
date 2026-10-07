// 3041i (Tages-Review 3040, T2) — from 12 the server sends its guardians no
// notice about the child any more (3023a, Aras 3022 Q27). Three server pushes
// carried such a notice and are held back from 12; nothing tested them:
//
//   * `child_device_hold_changed` (`notifyChildDeviceHold`) — a device of the
//     child waits for the guardian's yes. From 12 the guardian decides no
//     devices; a waiting one from the time before tells him nothing more.
//   * `child_linked` (`/identity/link`, the guardians propagated to a new
//     device of the child) — that the child has a new device.
//   * `child_fsk_upgraded` (`setVerifiedAccountFsk`) — told while the child
//     was under 12 (the step OVER 12 ends his own levers), no more from 12.
//
// Each is measured twice on the same guardian line: below 12 the notice
// arrives [Gegenprobe — the test can see it], from 12 it does not.
//
// Mutant: tests/mutants/signaling-server/child-notice-from-12.smoke.mjs.patch
// takes the three guards out → red (each of 1b, 2b, 3b fails on its own guard).
//
// Lauf: node signaling-server/child-notice-from-12.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online, signEudiRegister, signIdentityLink, signChildLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-notice-from-12-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// The verified levels stand in the hand list before the start; they are set
// at the child's next WS login (`applyManualAccountFsk`).
const G = await makeIdentity();   // guardian, confirmed adult
const U = await makeIdentity();   // child that is lifted 0 → 12 (3a)
const S = await makeIdentity();   // child already at 12, lifted to 16 (3b)

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [G.id]: 18, [U.id]: 12, [S.id]: 16 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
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
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
const pause = (ms = 400) => new Promise((r) => setTimeout(r, ms));

/** The child's level as the server keeps it — the test phase's self-declaration, written straight in. */
function setFsk(deviceId, level) {
  const d = new Database(TEST_DB);
  try { d.prepare(`UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`).run(level, deviceId); } finally { d.close(); }
}
// Child side of the hold: `<caller>device_hold_<action><new><ts>`.
async function deviceHold(caller, action, newId, extra = {}) {
  const timestamp = new Date().toISOString();
  return post('/identity/device-hold', {
    action, device_id: caller.id, new_device_id: newId, timestamp,
    signature: await sign(caller, caller.id + 'device_hold_' + action + newId + timestamp),
    public_key_jwk: caller.jwk, ...extra,
  });
}
async function holdAnswer(guardian, childId, deviceId, approve) {
  const timestamp = new Date().toISOString();
  return post('/child-settings/device-holds', {
    action: 'answer', guardian_id: guardian.id, child_id: childId, device_id: deviceId, approve, timestamp,
    signature: await sign(guardian, guardian.id + 'child_device_hold_answer' + childId + deviceId + (approve ? 'yes' : 'no') + timestamp),
    guardian_public_key_jwk: guardian.jwk,
  });
}
// Pairing as `addThisDeviceToEudi` does: the new id signs, the old one proves itself (`hold_claim`).
async function linkWithClaim(newIdentity, claimIdentity, hash) {
  const timestamp = new Date().toISOString();
  return post('/identity/link', {
    eudi_hash: hash, device_id: newIdentity.id, device_name: 'Neues Gerät', key_material: 'software',
    public_key_jwk: newIdentity.jwk, timestamp,
    signature: await sign(newIdentity, newIdentity.id + 'identity_link' + hash + timestamp),
    hold_claim: {
      device_id: claimIdentity.id,
      signature: await sign(claimIdentity, claimIdentity.id + 'device_hold_claim' + newIdentity.id + hash + timestamp),
      public_key_jwk: claimIdentity.jwk,
    },
  });
}
/** A child account under its own anchor, linked with G. */
async function childOf(ident, hash, name) {
  assertEq((await post('/eudi/register', await signEudiRegister(ident, hash))).status, 200, `setup: ${name} Anker`);
  assertEq((await post('/identity/link', await signIdentityLink(ident, hash, { device_name: name }))).status, 200, `setup: ${name} verknüpft`);
  assertEq((await post('/child-link', await signChildLink(ident, G))).status, 200, `setup: ${name} mit G`);
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');

  // The guardian: confirmed, online, every frame written down.
  const HG = 'eudi-hash-3041i-verwalter';
  assertEq((await post('/eudi/register', await signEudiRegister(G, HG))).status, 200, 'setup: G Anker');
  assertEq((await post('/identity/link', await signIdentityLink(G, HG, { device_name: 'G' }))).status, 200, 'setup: G verknüpft');
  const gWs = await online(TEST_PORT, G);
  sockets.push(gWs);
  const seen = [];
  gWs.on('message', (m) => { try { seen.push(JSON.parse(m.toString())); } catch {} });
  const count = (type, pred = () => true) => seen.filter((e) => e.type === type && pred(e)).length;

  const K = await makeIdentity();
  const HK = 'eudi-hash-3041i-kind';
  await childOf(K, HK, 'Kind K');

  console.log('--- 1) child_device_hold_changed ---');
  const N0 = await makeIdentity();
  let before = count('child_device_hold_changed');
  assertEq((await deviceHold(K, 'request', N0.id)).json?.status, 'pending', '1a unter 12: K fragt für N0');
  await pause();
  assertEq(count('child_device_hold_changed') > before, true, '1a unter 12: G bekommt child_device_hold_changed [Gegenprobe]');

  // The child turns 12 while N0 still waits; the waiting device reports a new
  // name and the child withdraws the question — both used to notify G.
  setFsk(K.id, 12);
  before = count('child_device_hold_changed');
  assertEq((await deviceHold(N0, 'status', N0.id, { device_name: 'Anderer Name' })).status, 200, '1b ab 12: N0 meldet einen neuen Namen');
  assertEq((await deviceHold(K, 'withdraw', N0.id)).status, 200, '1b ab 12: K zieht die Frage zurück');
  await pause();
  assertEq(count('child_device_hold_changed'), before, '1b ab 12: G bekommt KEIN child_device_hold_changed');

  console.log('--- 2) child_linked ---');
  // Below 12: K's new device waits for G's yes; G says yes, it couples
  // and G hears of it.
  setFsk(K.id, 0);
  const R0 = await makeIdentity();
  const R1 = await makeIdentity();
  assertEq((await holdAnswer(G, K.id, R0.id, true)).json?.state, 'approved', '2a unter 12: G sagt Ja für R0');
  before = count('child_linked', (e) => e.child_id === R1.id);
  assertEq((await linkWithClaim(R1, R0, HK)).status, 200, '2a unter 12: R1 koppelt');
  await pause();
  assertEq(count('child_linked', (e) => e.child_id === R1.id) > before, true, '2a unter 12: G bekommt child_linked für R1 [Gegenprobe]');

  setFsk(K.id, 12);
  const T3 = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(T3, HK, { device_name: 'T3' }))).status, 200, '2b ab 12: T3 koppelt direkt');
  await pause();
  assertEq(count('child_linked', (e) => e.child_id === T3.id), 0, '2b ab 12: G bekommt KEIN child_linked für T3');

  console.log('--- 3) child_fsk_upgraded ---');
  await childOf(U, 'eudi-hash-3041i-unter', 'Kind U');
  await childOf(S, 'eudi-hash-3041i-schon12', 'Kind S');
  setFsk(S.id, 12);
  // The next login applies the hand list: U 0 → 12, S 12 → 16.
  sockets.push(await online(TEST_PORT, U, { fsk: 0 }));
  await pause();
  assertEq(count('child_fsk_upgraded', (e) => e.child_id === U.id && e.new_fsk === 12), 1, '3a über 12: G bekommt child_fsk_upgraded (12) [Gegenprobe]');
  sockets.push(await online(TEST_PORT, S, { fsk: 12 }));
  await pause();
  const sLevel = new Database(TEST_DB);
  const sNow = sLevel.prepare(`SELECT fsk_stufe FROM user_auth WHERE device_id = ?`).get(S.id)?.fsk_stufe;
  sLevel.close();
  assertEq(sNow, 16, '3b S steht jetzt auf 16 (die Hochstufung lief)');
  assertEq(count('child_fsk_upgraded', (e) => e.child_id === S.id), 0, '3b 12 → 16: G bekommt KEIN child_fsk_upgraded');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
