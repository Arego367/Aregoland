// 2941bw — push_tokens keeps the channel and nothing about the person.
//
// The mirrored notification settings (459f: notify_messages, notify_sounds,
// reveal) were read by nobody, and the client stopped sending them in 2941c.
// A stored table that still has them (or the even older quiet_windows /
// tz_offset) is rebuilt at start with the four columns that stay.
//
//   1. An old database with all seven columns: after a start the table has
//      exactly device_id, token, provider, updated_at — and the row is kept.
//   2. A fresh database: the same four columns, nothing added.
// 3407: plus `wake_key` — the install's key the wake-up kind is sealed under
// (wake-seal.js); a key, nothing about the person.
//
// Läuft als:  node signaling-server/push-tokens-slim.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STAY = ['device_id', 'token', 'provider', 'updated_at', 'wake_key'];
let failed = 0;
const check = (cond, label, detail = '') => {
  console.log(`${cond ? 'ok' : 'FAIL'}: ${label}${cond || !detail ? '' : ` — ${detail}`}`);
  if (!cond) failed++;
};

async function boot(dbPath) {
  const port = await smokePort();
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: dbPath, PORT: String(port), NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += String(d); });
  child.stderr.on('data', (d) => { log += String(d); });
  // A server that refuses to start (e.g. the export check, 2458) exits on its
  // own — the wait must see that instead of polling into the void.
  let exited = false;
  const gone = new Promise((r) => child.once('exit', () => { exited = true; r(); }));
  const until = Date.now() + 15_000;
  let up = false;
  while (Date.now() < until && !up && !exited) {
    try { up = (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch {}
    if (!up) await new Promise((r) => setTimeout(r, 200));
  }
  if (!exited) child.kill('SIGTERM');
  await gone;
  return { up, log };
}

const columns = (dbPath) => {
  const db = new Database(dbPath, { readonly: true });
  try { return db.prepare(`PRAGMA table_info(push_tokens)`).all().map((c) => c.name); } finally { db.close(); }
};
const cleanup = (p) => { for (const f of [p, `${p}-wal`, `${p}-shm`]) { try { if (existsSync(f)) unlinkSync(f); } catch {} } };

// ── 1. An old database ───────────────────────────────────────────────────────
const OLD = smokeDbPath('push-tokens-slim-old.db');
const WHEN = Date.now() - 60_000;
cleanup(OLD);
{
  const db = new Database(OLD);
  // Schema generation 2 (server.js, 376m) — without it the server takes the
  // file for a pre-376m database and drops every table, row included.
  db.pragma('user_version = 2');
  db.exec(`CREATE TABLE push_tokens (
    device_id TEXT NOT NULL,
    token        TEXT NOT NULL,
    provider     TEXT NOT NULL CHECK(provider IN ('fcm','webpush')),
    updated_at   INTEGER NOT NULL,
    notify_messages INTEGER NOT NULL DEFAULT 1,
    notify_sounds   INTEGER NOT NULL DEFAULT 1,
    reveal          TEXT NOT NULL DEFAULT 'none',
    PRIMARY KEY (device_id, token)
  )`);
  // Recent, or the 90-day cleanup at start would take the row, not the rebuild.
  db.prepare(`INSERT INTO push_tokens VALUES ('AC-OLD', 'tok-1', 'fcm', ?, 0, 0, 'full')`).run(WHEN);
  db.close();
}
try {
  const { up, log } = await boot(OLD);
  check(up, '1 the server starts on an old database', log.slice(-800));
  const cols = columns(OLD);
  check(JSON.stringify(cols) === JSON.stringify(STAY), '1 the setting columns are gone', JSON.stringify(cols));
  const db = new Database(OLD, { readonly: true });
  const row = db.prepare(`SELECT device_id, token, provider, updated_at FROM push_tokens`).get();
  db.close();
  check(row?.device_id === 'AC-OLD' && row?.token === 'tok-1' && row?.provider === 'fcm' && row?.updated_at === WHEN,
    '1 the channel itself is kept', JSON.stringify(row));
} finally {
  cleanup(OLD);
}

// ── 2. A fresh database ──────────────────────────────────────────────────────
const FRESH = smokeDbPath('push-tokens-slim-fresh.db');
cleanup(FRESH);
try {
  const { up, log } = await boot(FRESH);
  check(up, '2 the server starts on a fresh database', log.slice(-800));
  const cols = columns(FRESH);
  check(JSON.stringify(cols) === JSON.stringify(STAY), '2 a fresh table has only the four columns and wake_key', JSON.stringify(cols));
} finally {
  cleanup(FRESH);
}

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nALL PASS');
