// Regression 1845 — push limiters hold under concurrent requests.
//
// The bug: /push/wakeup read the per-sender count, then awaited the signature
// check, and only afterwards recorded the stamp. Every request arriving during
// that await saw the old count: 20 sequential wakeups → 5 accepted, 20
// concurrent → 20 accepted. /push/sync-wakeup and /push/call had the same order.
// Fix: `takeRateSlot` counts and records in one synchronous turn after the
// last await.
//
// Checked:
//   1. /push/wakeup, 20 sequential → exactly 5 accepted (control).
//   2. /push/wakeup, 20 concurrent → exactly 5 accepted.
//   3. /push/sync-wakeup: 20 siblings → all pass; 20 concurrent at one sibling → 5 slots.
//   4. /push/call, 20 concurrent → exactly 5 accepted.
//   5. 20 concurrent forged wakeups in a sender's name (wrong key) take none of
//      that sender's slots: their 5 real ones still pass afterwards.
//   6. 3536c: five silent `revoke` knocks take none of the sender's message
//      slots — its 5 message wakes still pass; the silent pot is capped itself.
//
// Run: node signaling-server/push-rate-slot.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentityWide, signIdentityLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('push-rate-slot-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const N = 20;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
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
    if (childExit) throw new Error(`server exited at start (code=${childExit.code}, signal=${childExit.signal})`);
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
  return r.status;
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
// Mirrors sendWakeup / sendSyncWakeup (2943 B LOW 14b/c): the v2 string names
// the route and, for /push/wakeup, covers kind, test and delay_ms.
async function signPair(sender, targetId, extra = {}, route = 'push-wakeup') {
  const timestamp = new Date().toISOString();
  const kind = extra.kind ?? 'message';
  const fields = route === 'push-wakeup'
    ? [sender.id, targetId, timestamp, kind, extra.test === true ? '1' : '0', String(Math.floor(Number(extra.delay_ms)) || 0)]
    : [sender.id, targetId, timestamp];
  return {
    device_id: sender.id, target_device_id: targetId, kind, public_key_jwk: sender.jwk, sig_v: 2,
    signature: await sign(sender, `aregoland/${route}/v2|${fields.join('|')}`), timestamp, ...extra,
  };
}
// Mirrors sendCallPush (v2): id, target, room, callType, ts.
async function signCall(caller, targetId, room) {
  const timestamp = new Date().toISOString();
  return {
    device_id: caller.id, target_device_id: targetId, room, permit: null, public_key_jwk: caller.jwk, sig_v: 2,
    signature: await sign(caller, `aregoland/push-call/v2|${caller.id}|${targetId}|${room}|audio|${timestamp}`), timestamp,
  };
}
const count = (statuses, s) => statuses.filter((x) => x === s).length;

let failed = false;
try {
  await waitForReady();
  console.log('server ready');
  const targets = await Promise.all(Array.from({ length: N }, () => makeIdentityWide()));

  // 1) control: sequential
  const seq = await makeIdentityWide();
  const seqStatuses = [];
  for (const t of targets) seqStatuses.push(await post('/push/wakeup', await signPair(seq, t.id)));
  assertEq(count(seqStatuses, 200), 5, '1 wakeup sequential accepted');
  assertEq(count(seqStatuses, 429), N - 5, '1 wakeup sequential rejected');

  // 2) wakeup concurrent — bodies signed first, then fired together
  const par = await makeIdentityWide();
  const parBodies = await Promise.all(targets.map((t) => signPair(par, t.id)));
  const parStatuses = await Promise.all(parBodies.map((b) => post('/push/wakeup', b)));
  assertEq(count(parStatuses, 200), 5, '2 wakeup concurrent accepted');
  assertEq(count(parStatuses, 429), N - 5, '2 wakeup concurrent rejected');

  // 3) sync-wakeup concurrent
  // 1883: der stille Abgleich-Weckruf geht nur noch an EIGENE Geräte — Sender und
  // Ziele hängen darum unter einem gemeinsamen Konto-Anker. Eigene Ziele, nicht
  // die von oben: der Anker soll nur hier wirken.
  const syncer = await makeIdentityWide();
  const syncTargets = await Promise.all(Array.from({ length: N }, () => makeIdentityWide()));
  const SYNC_HASH = 'eudi-hash-1845-sync-slot';
  for (const d of [syncer, ...syncTargets]) {
    const st = await post('/identity/link', await signIdentityLink(d, SYNC_HASH));
    if (st !== 200) throw new Error(`FAIL 3 setup: link ${d.id} → ${st}`);
  }
  // 2943 (step J MED 2): the pot is per sender AND sibling — N different own
  // devices are all woken; N concurrent calls at ONE sibling still take
  // exactly 5 slots (the atomic slot is what this file pins).
  const syncBodies = await Promise.all(syncTargets.map((t) => signPair(syncer, t.id, {}, 'push-sync-wakeup')));
  const syncStatuses = await Promise.all(syncBodies.map((b) => post('/push/sync-wakeup', b)));
  assertEq(count(syncStatuses, 429), 0, '3a sync-wakeup to N different siblings: none rejected');
  const oneBodies = await Promise.all(syncTargets.map(() => signPair(syncer, syncTargets[0].id, {}, 'push-sync-wakeup')));
  const oneStatuses = await Promise.all(oneBodies.map((b) => post('/push/sync-wakeup', b)));
  // The first sibling already took one slot in 3a.
  assertEq(N - count(oneStatuses, 429), 4, '3b sync-wakeup concurrent at one sibling accepted');
  assertEq(count(oneStatuses, 429), N - 4, '3b sync-wakeup concurrent at one sibling rejected');

  // 4) call concurrent
  const caller = await makeIdentityWide();
  const callBodies = await Promise.all(targets.map((t, i) => signCall(caller, t.id, `room-1845-${i}`)));
  const callStatuses = await Promise.all(callBodies.map((b) => post('/push/call', b)));
  assertEq(count(callStatuses, 200), 5, '4 call concurrent accepted');
  assertEq(count(callStatuses, 429), N - 5, '4 call concurrent rejected');

  // 5) forged flood in someone else's name costs them nothing
  const victim = await makeIdentityWide();
  const forger = await makeIdentityWide();
  const forged = await Promise.all(targets.map(async (t) => {
    const b = await signPair(forger, t.id);
    b.device_id = victim.id;
    return b;
  }));
  const forgedStatuses = await Promise.all(forged.map((b) => post('/push/wakeup', b)));
  assertEq(count(forgedStatuses, 200), 0, '5 forged wakeups accepted');
  const realBodies = await Promise.all(targets.slice(0, 5).map((t) => signPair(victim, t.id)));
  const realStatuses = await Promise.all(realBodies.map((b) => post('/push/wakeup', b)));
  assertEq(count(realStatuses, 200), 5, '5 victim real wakeups after forged flood accepted');

  // 6) silent knocks have their own pot
  const knocker = await makeIdentityWide();
  const knockStatuses = [];
  for (const t of targets.slice(0, 6)) knockStatuses.push(await post('/push/wakeup', await signPair(knocker, t.id, { kind: 'revoke' })));
  assertEq(count(knockStatuses, 200), 5, '6a silent revoke accepted');
  assertEq(count(knockStatuses, 429), 1, '6a silent revoke over its own pot rejected');
  const afterKnocks = [];
  for (const t of targets.slice(0, 5)) afterKnocks.push(await post('/push/wakeup', await signPair(knocker, t.id)));
  assertEq(count(afterKnocks, 200), 5, '6b message wakes after silent knocks accepted');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
