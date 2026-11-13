// The caller pot of `/push/call` counts targets, not pushes (4868c).
//
// THE CASE: a 1:1 call sends one ring push per device of the callee. Emma
// called Aras (phone + PC) three times in 32 s on 12.11: two pushes per call,
// so the third call's second push met the caller pot (5 per minute) and got
// 429 — her own redials had burnt it.
//
// Now a ring to a target this caller already rang inside the minute takes no
// new caller slot; five DIFFERENT targets per minute stay the bound.
//   1. Three calls to two devices (six pushes) → all 200. [core]
//   2. Three more different targets → 200 (five targets in all).
//   3. A sixth different target → 429 rate_limit. [core]
//   4. A redial to an already rung target still → 200.
//
// Run: node signaling-server/push-call-redial.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, online, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('push-call-redial-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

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
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

async function ring(caller, targetId) {
  const room = `${caller.id}:${targetId}`;
  const timestamp = new Date().toISOString();
  const signature = await sign(caller, pushSignedStringV2('push-call', [caller.id, targetId, room, 'audio', timestamp]));
  const r = await fetch(`${BASE}/push/call`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': '198.51.100.20' },
    body: JSON.stringify({ device_id: caller.id, target_device_id: targetId, room, signature, timestamp, sig_v: 2 }),
  });
  return r.status;
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  const caller = await makeIdentity();
  sockets.push(await online(TEST_PORT, caller, { fsk: 18 }));
  const targets = [];
  for (let i = 0; i < 6; i++) targets.push((await makeIdentity()).id);

  // 1. Three calls, each ringing both devices of the callee.
  for (let call = 1; call <= 3; call++) {
    assertEq(await ring(caller, targets[0]), 200, `1 call ${call} device 1`);
    assertEq(await ring(caller, targets[1]), 200, `1 call ${call} device 2 [core]`);
  }
  // 2. Three more different targets: five in all.
  for (let i = 2; i < 5; i++) assertEq(await ring(caller, targets[i]), 200, `2 target ${i + 1}`);
  // 3. A sixth different target is over the caller's bound.
  assertEq(await ring(caller, targets[5]), 429, '3 sixth target held [core]');
  // 4. A redial to a target already rung passes.
  assertEq(await ring(caller, targets[0]), 200, '4 redial passes');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
