// 3217ce — what of a Haus touches the server, as counts (haus-stats.js).
//
// Two halves:
//   * the pure parts on fixed input: the counter (kinds, bytes, copies, an
//     unknown kind ignored, drain empties it), the 28-day sum (content apart
//     from connecting, an old day left out), the table classification (the
//     five allowed kinds (`ban` since 3299), `beyond`, and an unlisted `space_id` table as
//     `unclassified`);
//   * a REAL server with a throwaway database: `GET /admin/haus-stats` answers
//     403 without CC's token, 200 with it; one sealed `/space-sync` shows up as
//     one `space_sync` frame with one copy; the real schema has NO unclassified
//     Haus table (a new table with `space_id` must be put into HAUS_TABLES);
//     and nothing in the answer names a device or a space.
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
import {
  classifyHausTables, createHausRelayCounter, hausRoomKind, summarizeHausRelay, HAUS_TABLES,
} from './haus-stats.js';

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

// ── The pure parts ──────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-15T12:00:00.000Z');

await check('room names map to their kind, other rooms to none', async () => {
  eq(hausRoomKind('space-chat:s1:c1'), 'room_chat', 'chat');
  eq(hausRoomKind('space-meta:s1'), 'room_meta', 'meta');
  eq(hausRoomKind('space-mls:s1'), 'room_mls', 'mls');
  eq(hausRoomKind('inbox:abc'), null, 'inbox');
  eq(hausRoomKind('a:b'), null, 'pair room');
  eq(hausRoomKind(undefined), null, 'nothing');
});

await check('the counter adds per day and kind, ignores an unknown kind, drain empties it', async () => {
  let t = NOW;
  const c = createHausRelayCounter(() => t);
  c.count('room_chat', 100, 3);
  c.count('room_chat', 50, 2);
  c.count('call_signal', 10, 1);
  c.count('no_such_kind', 999, 9);
  t = NOW + DAY;
  c.count('space_sync', 40, 0);
  const rows = c.drain().sort((a, b) => (a.day + a.kind).localeCompare(b.day + b.kind));
  eq(rows, [
    { day: '2026-11-15', kind: 'call_signal', frames: 1, bytes: 10, deliveries: 1 },
    { day: '2026-11-15', kind: 'room_chat', frames: 2, bytes: 150, deliveries: 5 },
    { day: '2026-11-16', kind: 'space_sync', frames: 1, bytes: 40, deliveries: 0 },
  ], 'rows');
  eq(c.drain(), [], 'empty after drain');
});

await check('the 28-day sum keeps content apart from connecting and drops older days', async () => {
  const s = summarizeHausRelay([
    { day: '2026-11-15', kind: 'room_chat', frames: 2, bytes: 150, deliveries: 5 },
    { day: '2026-11-15', kind: 'room_chat', frames: 1, bytes: 10, deliveries: 1 }, // same day again (unflushed)
    { day: '2026-10-19', kind: 'space_sync', frames: 4, bytes: 400, deliveries: 4 }, // day 28: in
    { day: '2026-10-18', kind: 'space_sync', frames: 9, bytes: 900, deliveries: 9 }, // day 29: out
    { day: '2026-11-01', kind: 'call_signal_plain', frames: 3, bytes: 30, deliveries: 3 },
    { day: '2026-11-01', kind: 'bogus', frames: 7, bytes: 7, deliveries: 7 },
  ], NOW);
  eq(s.since, '2026-10-19', 'since');
  eq(s.kinds.room_chat, { content: true, frames: 3, bytes: 160, deliveries: 6 }, 'room_chat');
  eq(s.kinds.space_sync, { content: true, frames: 4, bytes: 400, deliveries: 4 }, 'space_sync');
  eq(s.kinds.call_signal_plain.content, false, 'call setup is connecting');
  eq(s.total, {
    content: { frames: 7, bytes: 560, deliveries: 10 },
    connect: { frames: 3, bytes: 30, deliveries: 3 },
  }, 'totals');
});

await check('tables: allowed kinds, beyond, an unlisted space_id table is unclassified, others left out', async () => {
  const r = classifyHausTables({
    public_spaces: ['space_id', 'name'],
    space_channel_acl: ['space_id', 'channel_id', 'reader_ids'],
    al_id_registry: ['device_id', 'al_id', 'kind'],
    brand_new_table: ['space_id', 'secret'],
    space_bans: ['id', 'space_id', 'eudi_hash', 'banned_since', 'banned_until', 'objection_contact'],
    user_auth: ['device_id', 'fsk_stufe'],
  }, { public_spaces: 2, space_channel_acl: 0, al_id_registry: 1, brand_new_table: 4, space_bans: 3 });
  eq(r.tables.map(t => [t.table, t.kind, t.allowed, t.rows]), [
    ['al_id_registry', 'number', true, 1],
    ['brand_new_table', 'unclassified', false, 4],
    ['public_spaces', 'directory', true, 2],
    ['space_bans', 'ban', true, 3],
    ['space_channel_acl', 'beyond', false, 0],
  ], 'lines');
  eq([r.beyond_tables, r.beyond_with_rows], [2, 1], 'beyond counts');
});

// ── The endpoint, on a real server ──────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('haus-stats-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TOKEN = 'haus-stats-smoke-3217';
const SPACE_ID = 'sp-haus-stats-3217ce';
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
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

  const sender = await makeIdentity();
  const target = await makeIdentity();
  let sessionToken = null;
  sockets.push(await online(TEST_PORT, sender, { onAuthOk: (m) => { sessionToken = m.session_token ?? null; } }));
  sockets.push(await online(TEST_PORT, target));
  truthy(!!sessionToken, 'sender got a session token');

  const stats = async () => {
    const r = await fetch(`${BASE}/admin/haus-stats`, { headers: { authorization: `Bearer ${TOKEN}` } });
    eq(r.status, 200, 'status');
    const text = await r.text();
    return { d: JSON.parse(text), text };
  };

  await check('the endpoint: token only', async () => {
    eq((await fetch(`${BASE}/admin/haus-stats`)).status, 403, 'without token');
    eq((await fetch(`${BASE}/admin/haus-stats`, { headers: { authorization: 'Bearer wrong' } })).status, 403, 'wrong token');
    const { d } = await stats();
    eq(d.relay.total.content.frames, 0, 'nothing passed yet');
    truthy(typeof d.computed_at === 'string', 'computed_at');
  });

  await check('one sealed /space-sync counts as one space_sync frame with one copy', async () => {
    const enc = { v: 1, sender_device_id: sender.id, signal_message: { type: 3, body: 'QkFTRTY0LUNJUEhFUlRFWFQ=' } };
    const r = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
      body: JSON.stringify({ target_user_id: target.id, space_id: SPACE_ID, enc }),
    });
    eq(r.status, 200, 'space-sync status');
    const { d, text } = await stats();
    eq(d.relay.kinds.space_sync.frames, 1, 'frames');
    eq(d.relay.kinds.space_sync.deliveries, 1, 'copies');
    truthy(d.relay.kinds.space_sync.bytes > 0, 'bytes');
    eq(d.relay.total.content.frames, 1, 'content total');
    for (const s of [sender.id, target.id, SPACE_ID]) truthy(!text.includes(s), `"${s}" in the answer`);
  });

  await check('the real schema: every Haus table is classified, and every listed one exists', async () => {
    const { d } = await stats();
    const unclassified = d.stored.tables.filter(t => t.kind === 'unclassified').map(t => t.table);
    eq(unclassified, [], 'unclassified Haus tables — put them into HAUS_TABLES in haus-stats.js');
    const present = new Set(d.stored.tables.map(t => t.table));
    eq(Object.keys(HAUS_TABLES).filter(t => !present.has(t)), [], 'HAUS_TABLES names a table the server does not create');
    const acl = d.stored.tables.find(t => t.table === 'space_channel_acl');
    eq([acl.kind, acl.allowed], ['beyond', false], 'reader lists are beyond');
    const dir = d.stored.tables.find(t => t.table === 'public_spaces');
    eq([dir.kind, dir.allowed], ['directory', true], 'directory is allowed');    const ban = d.stored.tables.find(t => t.table === 'space_bans');
    eq([ban.kind, ban.allowed], ['ban', true], 'the ban list is allowed (3299)');
    eq(ban.columns, ['id', 'space_id', 'eudi_hash', 'banned_since', 'banned_until', 'objection_contact'], 'the ban list holds no reason, device or setter');
  });
} catch (err) {
  fail++;
  console.error(`✗ run aborted — ${err?.message || err}`);
  console.error(out.join('').slice(-3000));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
