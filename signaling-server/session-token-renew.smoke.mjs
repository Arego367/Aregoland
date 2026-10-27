// Smoke-Test 3961c — a session token near its end is not handed back again.
//
// Diagnose #147 (27.10): the webview restarted at 18:10 and its login got back
// the token the server had first issued to that device around 07:12 (1171e: one
// device, one token). Its absolute 12 h ran out at 19:12; the app, back in front
// at 19:48, sent its first calls with it and got 401 on all of them. Checked
// here on the real server:
//   1. `auth_ok` names the token's remaining lifetime (`session_token_ttl_ms`);
//   2. a second login while the token has hours left gets the same one back;
//   3. a login while it has less than 30 min left gets a fresh one with a full
//      lifetime — and the old one still counts until its own end;
//   4. a token past its end is refused (401) and the next login is fresh.
//
// Lauf: node signaling-server/session-token-renew.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createHash } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('session-token-renew-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const HOUR = 60 * 60 * 1000;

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
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function check(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}
/** Logs in on a fresh line and returns { token, ttl } from its `auth_ok`. */
async function login(identity) {
  let got = null;
  const ws = await online(TEST_PORT, identity, { onAuthOk: (m) => { got = { token: m.session_token ?? null, ttl: m.session_token_ttl_ms }; } });
  try { ws.close(); } catch {}
  return got;
}
async function turnStatus(token) {
  return (await fetch(`${BASE}/turn-credentials`, { headers: { 'x-session-token': token } })).status;
}
/** Ages a token in the server's own database: it now ends `msFromNow` from now. */
function setEnd(token, msFromNow) {
  const db = new Database(TEST_DB);
  try {
    const hash = createHash('sha256').update(token).digest('hex');
    db.prepare('UPDATE session_tokens SET expires_at = ? WHERE hash = ?').run(Date.now() + msFromNow, hash);
  } finally { db.close(); }
}

let failed = false;
try {
  await waitForReady();
  const A = await makeIdentity();

  console.log('--- 1) auth_ok names the lifetime ---');
  const first = await login(A);
  check(typeof first?.token === 'string' && first.token.length > 0, '1 token issued');
  check(typeof first.ttl === 'number' && first.ttl > 11.9 * HOUR && first.ttl <= 12 * HOUR, `1 ttl ≈ 12 h (${first.ttl})`);

  console.log('--- 2) hours left → the same one back ---');
  const second = await login(A);
  check(second.token === first.token, '2 same token');
  check(second.ttl <= first.ttl, '2 its lifetime is not stretched');

  console.log('--- 3) less than 30 min left → a fresh one ---');
  setEnd(first.token, 10 * 60 * 1000);
  const third = await login(A);
  check(third.token && third.token !== first.token, '3 fresh token');
  check(third.ttl > 11.9 * HOUR, `3 with a full lifetime (${third.ttl})`);
  check(await turnStatus(first.token) === 200, '3 the old one still counts until its own end');
  check(await turnStatus(third.token) === 200, '3 the new one counts');

  console.log('--- 4) past its end → refused, next login fresh ---');
  setEnd(third.token, -1000);
  check(await turnStatus(third.token) === 401, '4 spent token refused');
  const fourth = await login(A);
  check(fourth.token && fourth.token !== third.token && fourth.ttl > 11.9 * HOUR, '4 next login gets a fresh one');

  console.log('\nALLE PRÜFUNGEN BESTANDEN');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.message ?? String(err)));
  for (const [kind, line] of childOutput.slice(-20)) console.error(`[server ${kind}] ${line.trimEnd()}`);
} finally {
  child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
