// 3471d — why a session token was refused, as counts (token-refusals.js).
//
// Two halves:
//   * the ledger on a throwaway database: the route words (no id passes), and
//     each cause — `lost` (this run issued it and never marked it gone),
//     `restart` (an earlier run issued it), `revoked`, `expired`, `unknown`
//     (never issued) — with its kind (`main` / `further` / `unseen`), and the
//     `issued` counts per kind; pruning keeps what is young;
//   * a REAL server: `GET /admin/token-refusals` answers 403 without CC's
//     token; a forged token on `/turn-credentials` is counted once as
//     `unknown · unseen · turn-credentials`; the line's real token is counted
//     as issued `main` and passes; nothing in the answer names the device or
//     carries a token.
//
// Runs in the deploy gate by itself: Phase 1b collects every
// signaling-server/*.smoke.mjs.
import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { openDb } from './db.js';
import { createTokenRefusalLedger, refusalRoute } from './token-refusals.js';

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

// ── The ledger ──────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-10-20T12:00:00.000Z');

await check('route words: one or two path segments, an id never passes', async () => {
  eq(refusalRoute('/identity/list?x=1'), 'identity/list', 'two segments');
  eq(refusalRoute('/turn-credentials'), 'turn-credentials', 'one segment');
  eq(refusalRoute('/whoami/AL-1002C'), 'whoami', 'AL-ID left out');
  eq(refusalRoute('/join-requests/mine/0f3a9c'), 'join-requests/mine', 'device id left out');
  eq(refusalRoute('/x/0123abcd'), 'x', 'hex left out');
  eq(refusalRoute(''), 'other', 'nothing');
  eq(refusalRoute(undefined), 'other', 'no url');
});

const LEDGER_DB = smokeDbPath('token-refusals-ledger.db');
rm(LEDGER_DB);
try {
  await check('each cause with its kind, and the issued counts', async () => {
    const db = openDb(LEDGER_DB);
    let t = NOW;
    const a = createTokenRefusalLedger({ db, boot: 'run-a', now: () => t });
    a.issued('tok-main', 'main', NOW + DAY / 2);
    a.issued('tok-further', 'further', NOW + DAY / 2);
    a.issued('tok-old', 'main', NOW + DAY / 2);
    a.gone('tok-further', 'revoked');
    a.gone('tok-old', 'expired');
    eq(a.refused('tok-main', '/identity/list'), 'lost', 'same run, never gone');
    const b = createTokenRefusalLedger({ db, boot: 'run-b', now: () => t });
    eq(b.refused('tok-main', '/identity/list'), 'restart', 'issued by the earlier run');
    eq(b.refused('tok-further', '/call/guardian-targets'), 'revoked', 'revoked');
    eq(b.refused('tok-old', '/turn-credentials'), 'expired', 'expired');
    eq(b.refused('never-issued', '/turn-credentials'), 'unknown', 'never issued');
    const rows = b.answer().rows.map((r) => [r.cause, r.kind, r.route, r.count]);
    eq(rows, [
      ['expired', 'main', 'turn-credentials', 1],
      ['issued', 'further', '-', 1],
      ['issued', 'main', '-', 2],
      ['lost', 'main', 'identity/list', 1],
      ['restart', 'main', 'identity/list', 1],
      ['revoked', 'further', 'call/guardian-targets', 1],
      ['unknown', 'unseen', 'turn-credentials', 1],
    ], 'rows');
    truthy(!JSON.stringify(b.answer()).includes('tok-'), 'a token in the answer');
    t = NOW + 20 * DAY;
    b.prune();
    eq(b.answer().rows, [], 'old counts gone');
    eq(db.exec('SELECT COUNT(*) FROM session_token_record')[0].values[0][0], 0, 'old records gone');
  });
} finally {
  rm(LEDGER_DB);
}

// ── The endpoint, on a real server ──────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('token-refusals-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TOKEN = 'token-refusals-smoke-3471';
rm(TEST_DB);
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '', MONITORING_STATS_TOKEN: TOKEN },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));
let exited = null;
child.on('exit', (code) => { exited = { code }; });

const sockets = [];
try {
  let ready = false;
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (exited) throw new Error(`server ended at start (code=${exited.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) throw new Error('server not ready');

  const stats = async (auth = `Bearer ${TOKEN}`) => {
    const r = await fetch(`${BASE}/admin/token-refusals`, { headers: auth ? { authorization: auth } : {} });
    return { status: r.status, text: await r.text() };
  };

  await check('without CC\'s token: 403', async () => {
    eq((await stats(null)).status, 403, 'no token');
    eq((await stats('Bearer wrong')).status, 403, 'wrong token');
  });

  await check('a forged token is counted once as unknown, the real one passes and is counted as issued', async () => {
    const me = await makeIdentity();
    let sessionToken = '';
    sockets.push(await online(TEST_PORT, me, { onAuthOk: (m) => { sessionToken = m.session_token || ''; } }));
    truthy(sessionToken, 'no session token in auth_ok');
    const forged = await fetch(`${BASE}/turn-credentials`, { headers: { 'x-session-token': 'f'.repeat(64) } });
    eq(forged.status, 401, 'forged token');
    const real = await fetch(`${BASE}/turn-credentials`, { headers: { 'x-session-token': sessionToken } });
    eq(real.status, 200, 'real token');
    const { status, text } = await stats();
    eq(status, 200, 'answer');
    const rows = JSON.parse(text).rows.map((r) => [r.cause, r.kind, r.route, r.count]);
    truthy(rows.some((r) => JSON.stringify(r) === JSON.stringify(['unknown', 'unseen', 'turn-credentials', 1])), `forged not counted once: ${JSON.stringify(rows)}`);
    truthy(rows.some((r) => r[0] === 'issued' && r[1] === 'main' && r[3] >= 1), `issued main missing: ${JSON.stringify(rows)}`);
    for (const s of [me.id, sessionToken, 'f'.repeat(64)]) truthy(!text.includes(s), 'an identifier or token in the answer');
  });
} catch (err) {
  fail++;
  console.error(`✗ run aborted — ${err?.message || err}`);
  console.error(out.join('').slice(-3000));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  rm(TEST_DB);
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
