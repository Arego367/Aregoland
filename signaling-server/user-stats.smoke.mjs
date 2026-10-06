// 2968 — aggregate user/house counts for KZ Monitoring (user-stats.js).
//
// Two halves:
//   * the counting itself, on fixed rows and a fixed clock: the buckets,
//     activity per age level, the cleanup's coming deletions per day, members
//     as people (two devices of one AL-ID are one member), the house floor,
//     exact small numbers (no mask since 2968j);
//   * a REAL server with a throwaway database: `GET /admin/user-stats` answers
//     403 without CC's token, 200 with it, and nothing in the answer names a
//     device or an AL-ID; `/api/public-stats` is gone (2961e) and answers 404.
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
import { computeUserStats, userStatsAnswer } from './user-stats.js';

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

// ── The counting, pure ──────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-15T12:00:00.000Z');
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const at = (days) => NOW + days * DAY;

// A (two devices, 2 days old, levels 0 and 16 → account 16), B (20 days, last
// seen 10 days ago, 12), C (56 days, online yesterday, 18), D (40 days, no
// device row → never, no level), T (anchor-era, last seen 60 days ago, 18).
const input = {
  alIdRows: [
    { alId: 'AL-A', createdAt: ago(2) }, { alId: 'AL-A', createdAt: ago(1) },
    { alId: 'AL-B', createdAt: ago(20) },
    { alId: 'AL-C', createdAt: ago(56) },
    { alId: 'AL-D', createdAt: ago(40) },
    { alId: 'AL-T', createdAt: ago(90) },
  ],
  devices: [
    // A's two devices fall on different days: the AL-ID goes with the later one.
    { deviceId: 'a1', alId: 'AL-A', lastSeen: ago(1), fsk: 16, deleteAt: at(2.5) },
    { deviceId: 'a2', alId: 'AL-A', lastSeen: ago(3), fsk: 0, deleteAt: at(0.5) },
    { deviceId: 'b1', alId: 'AL-B', lastSeen: ago(10), fsk: 12, deleteAt: at(-1) },
    { deviceId: 'c1', alId: 'AL-C', lastSeen: ago(1), fsk: 18, deleteAt: at(20) },
    { deviceId: 't1', alId: 'AL-T', lastSeen: ago(60), fsk: 18, deleteAt: at(120) },
    { deviceId: 'nest', alId: null, lastSeen: ago(0), fsk: 0, deleteAt: at(1) },
  ],
  houses: [
    // new, A (2 devices) + B → 2 members; floor 16 → B (12) is below
    { createdAt: ago(3), members: ['a1', 'a2', 'b1'], floor: 16 },
    // old, C online → active, 1 member, nobody below 18
    { createdAt: ago(56), members: ['c1'], floor: 18 },
    // old, T not seen for 60 days → not active
    { createdAt: ago(80), members: ['t1'], floor: 18 },
  ],
};
const raw = computeUserStats(input, NOW);

await check('AL-IDs: age and activity buckets, exact', async () => {
  const r = raw.al_ids;
  eq([r.total, r.new_7d, r.new_30d, r.older_30d], [5, 1, 2, 3], 'age');
  eq([r.online_7d, r.online_8_30d, r.online_older, r.online_never], [2, 1, 1, 1], 'activity');
});

await check('activity per age level; the account level is the highest over its devices', async () => {
  const f = raw.al_ids.by_fsk;
  eq(f['0'], { total: 0, online_7d: 0, online_8_30d: 0, online_older: 0, online_never: 0 }, 'level 0');
  eq(f['12'], { total: 1, online_7d: 0, online_8_30d: 1, online_older: 0, online_never: 0 }, 'level 12');
  eq(f['16'], { total: 1, online_7d: 1, online_8_30d: 0, online_older: 0, online_never: 0 }, 'level 16');
  eq(f['18'], { total: 2, online_7d: 1, online_8_30d: 0, online_older: 1, online_never: 0 }, 'level 18');
  eq(f.unknown, { total: 1, online_7d: 0, online_8_30d: 0, online_older: 0, online_never: 1 }, 'unknown');
});

await check('deletion: per day for 7 days (overdue on day 1), then 8–30, AL-ID with its last device', async () => {
  const d = raw.deletion;
  eq(d.by_day, [1, 0, 1, 0, 0, 0, 0], 'by day (B overdue → day 1, A at 2.5 days → day 3)');
  eq([d.days_8_30, d.next_30d], [1, 3], 'C at 20 days; T at 120 days not counted; the Nest has no AL-ID');
  eq([d.days_without_eudi, d.days_with_eudi], [180, 365], 'rules');
});

await check('houses: members are people, activity, floor, mean', async () => {
  const h = raw.houses;
  eq([h.total, h.new_7d, h.new_30d, h.active_7d], [3, 1, 1, 2], 'counts');
  eq([h.members_mean, h.members_max, h.below_level], [1.3, 2, 1], 'members');
});

await check('a member without an account row counts by its id, without a level', async () => {
  const h = computeUserStats({
    alIdRows: [], devices: input.devices,
    houses: [{ createdAt: ago(1), members: ['gone', 'c1'], floor: 18 }],
  }, NOW);
  eq([h.houses.members_mean, h.houses.below_level, h.houses.active_7d], [2, 0, 1], 'gone member');
});

await check('exact small numbers, no mask', async () => {
  const text = JSON.stringify(userStatsAnswer(raw, new Date(NOW).toISOString()));
  truthy(!text.includes('<'), 'a mask in the answer');
});

await check('nothing per person in the answer', async () => {
  const text = JSON.stringify(userStatsAnswer(raw, new Date(NOW).toISOString()));
  for (const s of ['AL-', 'a1', 't1', 'nest', ago(1).slice(0, 10)]) truthy(!text.includes(s), `"${s}" in the answer`);
});

// ── The endpoint, on a real server ──────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('user-stats-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TOKEN = 'user-stats-smoke-2968';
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

  const people = [await makeIdentity(), await makeIdentity()];
  for (const p of people) sockets.push(await online(TEST_PORT, p));

  await check('the endpoint: token only, counts only', async () => {
    eq((await fetch(`${BASE}/admin/user-stats`)).status, 403, 'without token');
    eq((await fetch(`${BASE}/admin/user-stats`, { headers: { authorization: 'Bearer wrong' } })).status, 403, 'wrong token');
    const r = await fetch(`${BASE}/admin/user-stats`, { headers: { authorization: `Bearer ${TOKEN}` } });
    eq(r.status, 200, 'status');
    const text = await r.text();
    const d = JSON.parse(text);
    eq(d.al_ids.total, 2, 'two fresh AL-IDs, exact');
    eq(d.al_ids.online_7d, 2, 'both online');
    eq(Object.values(d.al_ids.by_fsk).reduce((n, r) => n + r.online_7d, 0), 2, 'per level adds up');
    eq(d.houses.total, 0, 'no house');
    eq(d.deletion.next_30d, 0, 'nobody due');
    truthy(typeof d.computed_at === 'string', 'computed_at');
    for (const p of people) truthy(!text.includes(p.id), 'a device id in the answer');
    truthy(!/AL-/.test(text), 'an AL-ID in the answer');
  });

  // 2961e: `/api/public-stats` is gone altogether — nothing public counts users.
  await check('there are no public stats to carry it', async () => {
    const r = await fetch(`${BASE}/api/public-stats`);
    const text = await r.text();
    eq(r.status, 404, '/api/public-stats status');
    for (const k of ['al_ids', 'online_7d', 'below_level', 'members_mean', 'by_fsk', 'deletion']) truthy(!text.includes(k), `"${k}" public`);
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
