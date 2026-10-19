// The ring pot per target, split by the caller's network (3005).
//
// THE HOLE: `/push/call` kept ONE pot per target (6 rings/min, 2912v). A device
// id is a free key pair, so any stranger filled the pot with six made-up
// callers — and for the rest of the minute no real caller woke the target.
//
// Now the pot is per target AND caller network (IPv4 /24, IPv6 /64): one
// person still cannot ring a locked phone non-stop (he has few networks), but
// he no longer silences callers from anywhere else.
//
// The answer is the same 200 for every caller (2912v); what happened stands
// only in the data-sparse log line, which this smoke reads.
//   1. Six callers from network A → none hits the pot.
//   2. A seventh from network A → `target_ring_limit`. [core]
//   3. A caller from network B → passes the pot (`no_tokens`). [core]
//   4. IPv6: two addresses in one /64 share a pot, another /64 does not.
//
// Run: node signaling-server/ring-pot-network.smoke.mjs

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
const TEST_DB = smokeDbPath('ring-pot-network-smoke.db');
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
const logText = () => childOutput.map(([, l]) => l).join('');
const count = (needle) => logText().split(needle).length - 1;

// One ring; returns the `[push/call]` log line it produced.
async function ring(caller, targetId, ip) {
  const before = count('[push/call]');
  const room = `${caller.id}:${targetId}`;
  const timestamp = new Date().toISOString();
  const signature = await sign(caller, pushSignedStringV2('push-call', [caller.id, targetId, room, 'audio', timestamp]));
  const r = await fetch(`${BASE}/push/call`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-real-ip': ip },
    body: JSON.stringify({ device_id: caller.id, target_device_id: targetId, room, signature, timestamp, sig_v: 2 }),
  });
  if (r.status !== 200) throw new Error(`ring status ${r.status}`);
  const deadline = Date.now() + 2000;
  while (count('[push/call]') === before && Date.now() < deadline) await new Promise((res) => setTimeout(res, 20));
  const lines = logText().split('\n').filter((l) => l.includes('[push/call]'));
  return lines[lines.length - 1] || '';
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  const target = await makeIdentity();
  const callers = [];
  for (let i = 0; i < 11; i++) {
    const c = await makeIdentity();
    callers.push(c);
    sockets.push(await online(TEST_PORT, c, { fsk: 18 }));
  }

  // 1. Six from network A.
  for (let i = 0; i < 6; i++) {
    const line = await ring(callers[i], target.id, `198.51.100.${10 + i}`);
    assertEq(line.includes('target_ring_limit'), false, `1 caller ${i + 1} from net A passes`);
  }
  // 2. The seventh from network A.
  assertEq((await ring(callers[6], target.id, '198.51.100.77')).includes('target_ring_limit'), true, '2 seventh from net A held [core]');
  // 3. Network B is not held by A's pot.
  assertEq((await ring(callers[7], target.id, '203.0.113.5')).includes('target_ring_limit'), false, '3 caller from net B passes [core]');

  // 4. IPv6 /64: fill one /64 for a second target, then a sibling address is held, another /64 is not.
  const target6 = await makeIdentity();
  const six = ['2001:db8:1:2::1', '2001:db8:1:2::2', '2001:db8:1:2:0:0:0:3', '2001:db8:1:2::4', '2001:db8:1:2::5', '2001:db8:1:2::6'];
  for (let i = 0; i < six.length; i++) {
    // Callers 0..5 already spent one of their five own rings above; one more each is fine.
    const line = await ring(callers[i], target6.id, six[i]);
    assertEq(line.includes('target_ring_limit'), false, `4 ipv6 ring ${i + 1} passes`);
  }
  assertEq((await ring(callers[8], target6.id, '2001:db8:1:2:abcd::9')).includes('target_ring_limit'), true, '4 same /64 held');
  assertEq((await ring(callers[9], target6.id, '2001:db8:1:3::1')).includes('target_ring_limit'), false, '4 other /64 passes');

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
