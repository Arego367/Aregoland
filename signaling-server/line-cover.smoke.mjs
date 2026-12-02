// Smoke 5674 — cover frames for a line that asks (a child's place on a
// guardian's Nest, `line-cover.js`).
//
//   1. padFrameText pads any object frame to a multiple of 2048 bytes, keeps its fields.
//   2. The cover timer: Poisson gaps, at most 8 in any hour, stops when the line is gone.
//   3. Server: a proven line with `cover: true` gets `cover` frames of 2048 bytes;
//      a frame relayed into its inbox arrives padded to the same size; a line
//      without cover gets the frame as it was sent.
//   4. A line's own `cover` frame is dropped, never relayed.
//
// Run: node signaling-server/line-cover.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signWsAuth } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { padFrameText, coverFrameText, coverGap, startLineCover, COVER_FRAME_BYTES, COVER_MAX_PER_HOUR } from './line-cover.js';

let failed = false;
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }

// ── 1. Padding ────────────────────────────────────────────────────────────
console.log('--- padFrameText ---');
const knock = JSON.stringify({ type: 'nest_line_knock', v: 2, from: 'AC-1', to: 'AC-2', kid: 'k', at: 1, proof: 'p'.repeat(44), sig: 's'.repeat(88) });
const padded = padFrameText(knock);
assertEq(Buffer.byteLength(padded) % COVER_FRAME_BYTES, 0, 'knock padded to a multiple of 2048');
assertEq(Buffer.byteLength(padded), COVER_FRAME_BYTES, 'a knock fits one bucket');
const back = JSON.parse(padded);
assertEq(back.type, 'nest_line_knock', 'fields kept');
assertEq(back.sig, 's'.repeat(88), 'sig kept');
assertTrue(typeof back._pad === 'string' && /^[A-Za-z0-9]*$/.test(back._pad), '_pad is plain base64 letters');
assertTrue(padFrameText(knock) !== padded, 'fresh random pad each time');
const big = JSON.stringify({ type: 'x', d: 'y'.repeat(3000) });
assertEq(Buffer.byteLength(padFrameText(big)), 2 * COVER_FRAME_BYTES, 'a 3 KB frame goes to 4096');
const exact = JSON.stringify({ type: 'x', d: 'y'.repeat(COVER_FRAME_BYTES - 21) });
assertEq(Buffer.byteLength(padFrameText(exact)) % COVER_FRAME_BYTES, 0, 'a frame near a bucket edge still lands on a multiple');
assertEq(Buffer.byteLength(padFrameText('{}')), COVER_FRAME_BYTES, 'the empty object pads too');
assertEq(Buffer.byteLength(coverFrameText()), COVER_FRAME_BYTES, 'cover frame is one bucket');
assertEq(JSON.parse(coverFrameText()).type, 'cover', 'cover frame type');

// ── 2. The timer ──────────────────────────────────────────────────────────
console.log('--- startLineCover ---');
assertEq(coverGap(1000, 1), 1000, 'u=1 gives the minimum gap');
assertEq(coverGap(900_000, Math.exp(-1)), 900_000, 'u=1/e gives the mean');
{
  const timers = [];
  let t = 0;
  const sends = [];
  const c = startLineCover({ send: (x) => { sends.push(x); return true; }, now: () => t, gap: () => 1, setTimer: (fn) => { timers.push(fn); return { unref() {} }; }, clearTimer: () => {} });
  for (let i = 0; i < 20; i++) { t += 60_000; timers.shift()(); }
  assertEq(sends.length, COVER_MAX_PER_HOUR, '20 rolls in 20 min: only 8 sent (hour cap)');
  assertEq(c.sentInWindow(), COVER_MAX_PER_HOUR, 'window holds 8');
  t += 60 * 60_000; timers.shift()();
  assertEq(sends.length, COVER_MAX_PER_HOUR + 1, 'an hour later it sends again');
  assertEq(Buffer.byteLength(sends[0]), COVER_FRAME_BYTES, 'what it sends is a cover frame');
  c.stop();
  assertEq(timers.length, 1, 'stop leaves no new roll');
}
{
  const timers = [];
  let n = 0;
  startLineCover({ send: () => { n++; return false; }, gap: () => 1, setTimer: (fn) => { timers.push(fn); return null; }, clearTimer: () => {} });
  timers.shift()();
  assertEq(timers.length, 0, 'a gone line ends the cover');
  assertEq(n, 1, 'one try only');
}

// ── 3./4. Server ──────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('line-cover.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
let childExit = null;
const out = [];
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '', LINE_COVER_MEAN_MS: '300' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

const sockets = [];
async function open() {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const text = raw.toString();
    let m; try { m = JSON.parse(text); } catch { return; }
    const f = { m, bytes: Buffer.byteLength(text) };
    frames.push(f);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(f); }
  });
  const waitFor = (pred, ms = 3000) => {
    const hit = frames.find((f) => pred(f.m));
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve) => {
      const w = { pred, resolve };
      waiters.push(w);
      setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); resolve(null); } }, ms);
    });
  };
  return { ws, frames, waitFor, of: (type) => frames.filter((f) => f.m.type === type) };
}
async function login(identity, extra = {}) {
  const c = await open();
  const proof = await signWsAuth(identity, c.ws);
  c.ws.send(JSON.stringify({ type: 'auth', deviceId: identity.id, hideOnlineStatus: true, watchIds: [], ...extra, ...proof }));
  c.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${identity.id}` }));
  c.authOk = await c.waitFor((m) => m.type === 'auth_ok');
  c.joined = await c.waitFor((m) => m.type === 'joined' && m.room === `inbox:${identity.id}`);
  return c;
}
async function join(c, roomId) {
  c.ws.send(JSON.stringify({ type: 'join', roomId }));
  return c.waitFor((m) => m.type === 'joined' && m.room === roomId);
}

try {
  await waitForReady();
  console.log('--- server: a line with cover ---');
  const place = await makeIdentity();
  const plain = await makeIdentity();
  const sender = await makeIdentity();
  const p = await login(place, { cover: true });
  assertEq(p.authOk?.m.proven, true, 'place line proven');
  assertTrue(p.joined, 'place sits in its inbox');
  const q = await login(plain);
  assertTrue(q.joined, 'plain line sits in its inbox');

  const cov = await p.waitFor((m) => m.type === 'cover', 5000);
  assertTrue(cov, 'a cover frame comes unasked');
  assertEq(cov.bytes, COVER_FRAME_BYTES, 'cover frame is 2048 bytes');
  await new Promise((r) => setTimeout(r, 300));
  assertEq(q.of('cover').length, 0, 'a line that did not ask gets none');

  const s = await login(sender);
  assertTrue(await join(s, `inbox:${place.id}`), 'sender joins the place inbox');
  assertTrue(await join(s, `inbox:${plain.id}`), 'sender joins the plain inbox');
  const k = { type: 'nest_line_knock', v: 2, from: sender.id, kid: 'k1', at: Date.now(), proof: 'p'.repeat(44), sig: 's'.repeat(88) };
  s.ws.send(JSON.stringify({ ...k, to: place.id, room: `inbox:${place.id}` }));
  s.ws.send(JSON.stringify({ ...k, to: plain.id, room: `inbox:${plain.id}` }));
  const atPlace = await p.waitFor((m) => m.type === 'nest_line_knock');
  const atPlain = await q.waitFor((m) => m.type === 'nest_line_knock');
  assertTrue(atPlace && atPlain, 'both knocks arrive');
  assertEq(atPlace.bytes, COVER_FRAME_BYTES, 'the knock at the cover line is as big as a cover frame');
  assertEq(atPlace.m.sig, k.sig, 'the padded knock keeps its fields');
  assertEq(atPlain.m._pad, undefined, 'the plain line gets the knock unpadded');
  assertTrue(atPlain.bytes < COVER_FRAME_BYTES, 'plain knock is its own size');

  const other = await makeIdentity();
  s.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${other.id}`, _pad: 'x'.repeat(300) }));
  assertTrue(await s.waitFor((m) => m.type === 'joined' && m.room === `inbox:${other.id}`), 'a padded join is taken (the place pads its joins)');

  console.log('--- a line\'s own cover frame is dropped ---');
  p.ws.send(JSON.stringify({ type: 'cover', _pad: 'x'.repeat(900), room: `inbox:${plain.id}` }));
  await join(p, `inbox:${plain.id}`);
  p.ws.send(JSON.stringify({ type: 'cover', _pad: 'x'.repeat(900), room: `inbox:${plain.id}` }));
  await new Promise((r) => setTimeout(r, 500));
  assertEq(q.of('cover').length, 0, 'nothing relayed');
  assertEq(p.of('relay_refused').length, 0, 'no refusal either (silent)');

  const before = p.of('cover').length;
  p.ws.close();
  await new Promise((r) => setTimeout(r, 1500));
  assertEq(p.of('cover').length, before, 'closed line: no more covers');
  assertTrue(!childExit, 'server still up');
  console.log('PASS line-cover');
} catch (err) {
  failed = true;
  console.error(err.message);
  console.error(out.join('').slice(-3000));
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGTERM');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}
process.exit(failed ? 1 : 0);
