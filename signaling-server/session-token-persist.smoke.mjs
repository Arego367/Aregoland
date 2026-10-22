// 3471k — session tokens outlive a signaling restart (`session_tokens`).
//
// Until 3471k the tokens lived only in the process memory, and every restart
// (each landing on main) forgot them: every phone's next call came back 401
// until its line logged in again — the resume bursts of diagnose #75 (3471j).
//
// On a REAL server, twice on the same database:
//   * the line's token passes; the database holds its SHA-256, never the token;
//   * after a restart the same token still passes, and the refusal counts
//     (token-refusals.js) carry no `restart`;
//   * a new session of the device after the restart gets a fresh token, and
//     the old one stays valid beside it until its own expiry;
//   * a device removed from its account after the restart loses the token an
//     earlier run gave it (2912v holds across the restart);
//   * a forged token is still refused.
//
// Runs in the deploy gate by itself: Phase 1b collects every
// signaling-server/*.smoke.mjs.
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online, signEudiRegister, signIdentityLink, signIdentityUnlink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { openDb } from './db.js';

let ok = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { fail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function truthy(cond, label) { if (!cond) throw new Error(label); }
const rm = (p) => { for (const f of [p, p + '-wal', p + '-shm']) { try { if (existsSync(f)) unlinkSync(f); } catch {} } };

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('session-token-persist-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const STATS = 'session-token-persist-smoke-3471k';
rm(TEST_DB);

const out = [];
async function startServer() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '', MONITORING_STATS_TOKEN: STATS },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => out.push(b.toString()));
  child.stderr.on('data', (b) => out.push(b.toString()));
  let exited = null;
  child.on('exit', (code) => { exited = { code }; });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (exited) throw new Error(`server ended at start (code=${exited.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return child; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill('SIGKILL');
  throw new Error('server not ready');
}
async function stopServer(child) {
  const gone = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]);
}
const turn = async (token) => (await fetch(`${BASE}/turn-credentials`, { headers: { 'x-session-token': token } })).status;
const hash = (t) => createHash('sha256').update(t).digest('hex');
const post = async (path, body) => (await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
const login = async (me, sockets) => {
  let token = '';
  sockets.push(await online(TEST_PORT, me, { onAuthOk: (m) => { token = m.session_token || ''; } }));
  truthy(token, 'no session token in auth_ok');
  return token;
};

let child = null;
const sockets = [];
try {
  child = await startServer();
  const me = await makeIdentity();
  const first = await login(me, sockets);
  // An account of two devices: A removes B after the restart.
  const EUDI = 'eudi-hash-3471k-persist';
  const A = await makeIdentity();
  const B = await makeIdentity();
  eq(await post('/eudi/register', await signEudiRegister(A, EUDI)), 200, 'setup: A registered');
  eq(await post('/identity/link', await signIdentityLink(A, EUDI, { device_name: 'Handy A' })), 200, 'setup: A linked');
  eq(await post('/identity/link', await signIdentityLink(B, EUDI, { device_name: 'PC B' })), 200, 'setup: B linked');
  const tokenB = await login(B, sockets);

  await check('the token passes, and the database holds its hash, never the token', async () => {
    eq(await turn(first), 200, 'real token');
    const db = openDb(TEST_DB);
    try {
      const rows = db.exec('SELECT hash, device_id FROM session_tokens')[0]?.values ?? [];
      truthy(rows.some(([h, d]) => h === hash(first) && d === me.id), `no row by hash: ${JSON.stringify(rows)}`);
      truthy(!JSON.stringify(rows).includes(first), 'the token itself stands in the database');
    } finally { db.close(); }
  });

  for (const s of sockets.splice(0)) { try { s.close(); } catch {} }
  await stopServer(child);
  child = await startServer();

  await check('after a restart the same token still passes; no `restart` refusal', async () => {
    eq(await turn(first), 200, 'token after restart');
    const r = await fetch(`${BASE}/admin/token-refusals`, { headers: { authorization: `Bearer ${STATS}` } });
    eq(r.status, 200, 'refusal counts');
    const rows = (await r.json()).rows;
    truthy(!rows.some((x) => x.cause === 'restart'), `restart counted: ${JSON.stringify(rows)}`);
  });

  await check('a new session after the restart gets a fresh token; the old one stays valid beside it', async () => {
    const second = await login(me, sockets);
    truthy(second !== first, 'same token handed out again although the plain token is not kept');
    eq(await turn(second), 200, 'fresh token');
    eq(await turn(first), 200, 'old token until its own expiry');
  });

  await check('a device removed after the restart loses the token an earlier run gave it', async () => {
    eq(await turn(tokenB), 200, 'B before removal');
    eq(await post('/identity/unlink', await signIdentityUnlink(A, EUDI, B.id)), 200, 'A removes B');
    eq(await turn(tokenB), 401, 'B after removal');
    const db = openDb(TEST_DB);
    try {
      eq(db.exec('SELECT COUNT(*) FROM session_tokens WHERE device_id = ?', [B.id])[0].values[0][0], 0, 'B rows left');
    } finally { db.close(); }
  });

  await check('a forged token is still refused', async () => {
    eq(await turn('e'.repeat(64)), 401, 'forged token');
  });
} catch (err) {
  fail++;
  console.error(`✗ run aborted — ${err?.message || err}`);
  console.error(out.join('').slice(-3000));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  if (child) await stopServer(child);
  rm(TEST_DB);
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
