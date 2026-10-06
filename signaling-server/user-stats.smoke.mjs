// 2968 — aggregate user/house counts for KZ Monitoring (user-stats.js).
//
// Two halves:
//   * the counting itself, on fixed rows and a fixed clock: the buckets, the
//     test split at the dev/live separation, members as people (two devices of
//     one AL-ID are one member), the house floor, the masking
//     of 1–4 as "<5" and of the mean of a tiny group;
//   * a REAL server with a throwaway database: `GET /admin/user-stats` answers
//     403 without CC's token, 200 with it, and nothing in the answer names a
//     device or an AL-ID; `/api/public-stats` carries none of these figures.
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
import { TEST_SPLIT_AT, computeUserStats, maskSmall, maskUserStats } from './user-stats.js';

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
const BEFORE_SPLIT = '2026-09-20T10:00:00.000Z';
const BEFORE_SPLIT_SEEN = '2026-09-25T10:00:00.000Z';

// Real: A (two devices, 2 days old, levels 0 and 16 → account 16), B (20 days,
// last seen 10 days ago, 12), C (before the split but online yesterday → real, 18),
// D (60 days, a device without user_auth row → never, unknown level).
// Test: T1, T2 (before the split, last seen before it), T3 (anchor only, before the split).
const input = {
  alIdRows: [
    { alId: 'AL-A', createdAt: ago(2) }, { alId: 'AL-A', createdAt: ago(1) },
    { alId: 'AL-B', createdAt: ago(20) },
    { alId: 'AL-C', createdAt: BEFORE_SPLIT },
    { alId: 'AL-D', createdAt: ago(40) },
    { alId: 'AL-T1', createdAt: BEFORE_SPLIT }, { alId: 'AL-T2', createdAt: BEFORE_SPLIT },
    { alId: 'AL-T3', createdAt: BEFORE_SPLIT },
  ],
  devices: [
    { deviceId: 'a1', alId: 'AL-A', lastSeen: ago(1), fsk: 16 },
    { deviceId: 'a2', alId: 'AL-A', lastSeen: ago(3), fsk: 0 },
    { deviceId: 'b1', alId: 'AL-B', lastSeen: ago(10), fsk: 12 },
    { deviceId: 'c1', alId: 'AL-C', lastSeen: ago(1), fsk: 18 },
    { deviceId: 't1', alId: 'AL-T1', lastSeen: BEFORE_SPLIT_SEEN, fsk: 18 },
    { deviceId: 't2', alId: 'AL-T2', lastSeen: BEFORE_SPLIT_SEEN, fsk: 16 },
    { deviceId: 'nest', alId: null, lastSeen: ago(0), fsk: 0 },
  ],
  houses: [
    // real, new, A (2 devices) + B → 2 members; floor 16 → B (12) is below
    { createdAt: ago(3), members: ['a1', 'a2', 'b1'], floor: 16 },
    // real (before the split, C online since), 1 member, floor 18 → nobody below? C is 18
    { createdAt: BEFORE_SPLIT, members: ['c1'], floor: 18 },
    // test: before the split, only T1/T2, none seen since; T2 (16) below 18
    { createdAt: BEFORE_SPLIT, members: ['t1', 't2'], floor: 18 },
  ],
};
const raw = computeUserStats(input, NOW);

await check('AL-IDs: split, age and activity buckets', async () => {
  const r = raw.al_ids.real;
  eq([r.total, r.new_7d, r.new_30d, r.older_30d], [4, 1, 2, 2], 'real age');
  eq([r.online_7d, r.online_8_30d, r.online_older, r.online_never], [2, 1, 0, 1], 'real activity');
  const t = raw.al_ids.test;
  eq([t.total, t.new_30d, t.older_30d, t.online_older, t.online_never], [3, 0, 3, 2, 1], 'test');
});

await check('AL-IDs: the account level is the highest over its devices', async () => {
  eq(raw.al_ids.real.fsk, { 0: 0, 6: 0, 12: 1, 16: 1, 18: 1, unknown: 1 }, 'real fsk');
  eq(raw.al_ids.test.fsk, { 0: 0, 6: 0, 12: 0, 16: 1, 18: 1, unknown: 1 }, 'test fsk');
});

await check('houses: members are people, activity, floor, split', async () => {
  const r = raw.houses.real;
  eq([r.total, r.new_7d, r.new_30d, r.active_7d], [2, 1, 1, 2], 'real counts');
  eq([r.members_sum, r.members_max, r.below_level], [3, 2, 1], 'real members');
  const t = raw.houses.test;
  eq([t.total, t.active_7d, t.members_sum, t.below_level], [1, 0, 2, 1], 'test');
});

await check('a member without an account row counts by its id, without a level', async () => {
  const h = computeUserStats({
    alIdRows: [], devices: input.devices,
    houses: [{ createdAt: ago(1), members: ['gone', 'c1'], floor: 18 }],
  }, NOW);
  eq([h.houses.real.members_sum, h.houses.real.below_level, h.houses.real.active_7d], [2, 0, 1], 'gone member');
});

await check('masking: 1–4 → "<5", 0 and 5+ as they are, tiny group without mean', async () => {
  eq([maskSmall(0), maskSmall(1), maskSmall(4), maskSmall(5), maskSmall(120)], [0, '<5', '<5', 5, 120], 'maskSmall');
  const m = maskUserStats(raw, new Date(NOW).toISOString());
  eq(m.al_ids.real.total, '<5', 'real total');
  eq(m.al_ids.real.fsk['0'], 0, 'zero stays');
  eq(m.houses.real.members_mean, null, 'mean of 2 houses hidden');
  eq(m.test_split_at, TEST_SPLIT_AT, 'split named');
  const big = computeUserStats({
    alIdRows: [], devices: [],
    houses: Array.from({ length: 6 }, () => ({ createdAt: ago(1), members: ['x', 'y'], floor: 0 })),
  }, NOW);
  eq(maskUserStats(big, '').houses.real.members_mean, 2, 'mean of 6 houses');
});

await check('nothing per person in the masked answer', async () => {
  const text = JSON.stringify(maskUserStats(raw, new Date(NOW).toISOString()));
  for (const s of ['AL-', 'a1', 't1', 'nest', BEFORE_SPLIT]) truthy(!text.includes(s), `"${s}" in the answer`);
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
    eq(d.al_ids.real.total, '<5', 'two fresh AL-IDs, masked');
    eq(d.al_ids.real.online_7d, '<5', 'online, masked');
    eq(d.houses.real.total, 0, 'no house');
    truthy(typeof d.computed_at === 'string', 'computed_at');
    for (const p of people) truthy(!text.includes(p.id), 'a device id in the answer');
    truthy(!/AL-/.test(text), 'an AL-ID in the answer');
  });

  await check('the public stats carry none of it', async () => {
    const text = await (await fetch(`${BASE}/api/public-stats`)).text();
    for (const k of ['al_ids', 'online_7d', 'below_level', 'members_mean']) truthy(!text.includes(k), `"${k}" public`);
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
