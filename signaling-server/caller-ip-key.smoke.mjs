// Regression 1845h — an IP-keyed limiter counts under a key the caller cannot pick.
//
// The bug: every IP-keyed brake derived its key from the FIRST entry of
// x-forwarded-for. That entry is sent by the caller. nginx appends the real
// address (`$proxy_add_x_forwarded_for`) instead of replacing the header, so a
// caller who sends `X-Forwarded-For: <made up>` chose their own limiter key and
// the real address behind it was never read: 200 requests from one machine, a
// fresh value each time, not one rejection. Fix (`callerIp` in server.js):
// x-real-ip, else the LAST x-forwarded-for entry, else the socket.
//
// Driven through the existing 20/60 s IP brake on POST /space-url-request. The
// body is deliberately empty: until the brake bites the server answers 400
// (missing_fields), afterwards 429. So 429 count = brake bit, and no house, no
// founder and no Forgejo issue are involved.
//
// Checked (LIMIT = 20 per 60 s, N = 25 requests per case, each case its own key):
//   1. No proxy headers at all → brake bites on the socket address (control:
//      the measurement can see a brake bite).
//   2. THE REGRESSION. Caller rotates the x-forwarded-for prefix, nginx appends
//      one constant real address — `<made up N>, 198.51.100.11`. Old code read
//      entry 1 and saw 25 different callers → 0 rejections. New code reads the
//      last entry → brake bites.
//   3. nginx form: constant x-real-ip, x-forwarded-for rotating and fully made
//      up. The deposited value has to win over the claimed one → brake bites.
//   4. Counter-check against the opposite failure: two DIFFERENT callers must
//      still be told apart. A `callerIp` that returned a constant (e.g. the
//      Docker bridge address) would pass 1-3 and turn every brake into a lock
//      for everybody — and would look green. Each of the two gets its own 20.
//
// Run: node signaling-server/caller-ip-key.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('caller-ip-key-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const LIMIT = 20;   // /space-url-request: 20 per 60 s per IP
const N = 25;       // 5 over the limit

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
// One request against the brake. `headers` is what the caller (or nginx) sends.
async function hit(headers) {
  const r = await fetch(`${BASE}/space-url-request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: '{}',
  });
  return r.status;
}
// N requests, sequential so the order of the count is not a matter of luck.
// `headersFor(i)` may vary per request — that is exactly what is being measured.
async function run(n, headersFor) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await hit(headersFor(i)));
  return out;
}
const count = (statuses, s) => statuses.filter((x) => x === s).length;

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // 1) control — no proxy headers, key is the socket address
  const plain = await run(N, () => ({}));
  assertEq(count(plain, 429), N - LIMIT, '1 no headers rejected');
  assertEq(count(plain, 400), LIMIT, '1 no headers passed the brake');

  // 2) THE REGRESSION — caller rotates the prefix, nginx appended the real one
  const appended = await run(N, (i) => ({ 'X-Forwarded-For': `203.0.113.${i + 1}, 198.51.100.11` }));
  assertEq(count(appended, 429), N - LIMIT, '2 rotating x-forwarded-for prefix rejected');
  assertEq(count(appended, 400), LIMIT, '2 rotating x-forwarded-for prefix passed the brake');

  // 3) nginx form — x-real-ip is deposited, x-forwarded-for is claimed
  const real = await run(N, (i) => ({
    'X-Real-IP': '198.51.100.22',
    'X-Forwarded-For': `203.0.113.${i + 1}, 192.0.2.${i + 1}`,
  }));
  assertEq(count(real, 429), N - LIMIT, '3 rotating x-forwarded-for under constant x-real-ip rejected');
  assertEq(count(real, 400), LIMIT, '3 rotating x-forwarded-for under constant x-real-ip passed the brake');

  // 4) counter-check — two different callers keep two separate budgets
  const aHalf = await run(LIMIT, () => ({ 'X-Real-IP': '198.51.100.33' }));
  assertEq(count(aHalf, 429), 0, '4 first caller full budget rejected');
  const bHalf = await run(LIMIT, () => ({ 'X-Real-IP': '198.51.100.44' }));
  assertEq(count(bHalf, 429), 0, '4 second caller full budget rejected');
  const aOver = await hit({ 'X-Real-IP': '198.51.100.33' });
  assertEq(aOver, 429, '4 first caller one over budget');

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
