// Smoke-Test 5422i — a FROZEN app's line is taken as gone.
//
// Background (5422e, reports #320/#323, 26./27.11.2026): an Android app frozen
// in the background kept its signaling socket — the WebView's network process
// answers the server's protocol ping by itself — and stood in its pair room as
// present for 21 h. The partner's resend waker knocks only targets off the
// line, so nothing woke the phone. Node's built-in WebSocket (our test client)
// answers protocol pings the same way, without app code: a stand-in for the
// frozen page.
//
// HOLDS:
//   F1  a line that sent the app ping once and then goes silent is closed,
//       and its partner sees `peer_left` for the room
//   F2  a line that keeps pinging stays (no `peer_left`)
//   F3  a line that never sent an app ping stays (protocol pong alone, as before)
//   F4  the server says so in its log („app silent")
//
// Measured red: with the silence check removed from the heartbeat tick, F1 and
// F4 go red; with `_appPings` set on every frame instead of on `ping`, F3 goes red.
//
// Run: node signaling-server/app-silence.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('app-silence.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const TICK_MS = 250;
const SILENCE_MS = 1000;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const out = [];
let childExit = null;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    WS_HEARTBEAT_INTERVAL_MS: String(TICK_MS), WS_APP_SILENCE_MS: String(SILENCE_MS),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (code=${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await sleep(100);
  }
  throw new Error('server not ready');
}
function openWs() {
  return new Promise((r, j) => {
    const ws = new WebSocket(WS_URL);
    ws._msgs = [];
    ws._closed = false;
    ws.on('message', (raw) => { try { ws._msgs.push(JSON.parse(raw.toString())); } catch {} });
    ws.on('close', () => { ws._closed = true; });
    ws.on('error', () => {});
    ws.once('open', () => r(ws));
  });
}
async function waitFor(ws, pred, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const hit = ws._msgs.find(pred);
    if (hit) return hit;
    await sleep(30);
  }
  return null;
}
async function pair(room, a, b) {
  a.send(JSON.stringify({ type: 'join', roomId: room, selfId: `${room}-a`, mux: true }));
  await waitFor(a, (m) => m.type === 'joined' && m.room === room, 1500);
  b.send(JSON.stringify({ type: 'join', roomId: room, selfId: `${room}-b`, mux: true }));
  await waitFor(b, (m) => m.type === 'joined' && m.room === room, 1500);
  await waitFor(a, (m) => m.type === 'peer_joined' && m.room === room, 1500);
}

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};

try {
  await waitForReady();
  const frozen = await openWs(), partner1 = await openWs();
  const living = await openWs(), partner2 = await openWs();
  const silentOld = await openWs(), partner3 = await openWs();
  await pair('silence-f1:r', frozen, partner1);
  await pair('silence-f2:r', living, partner2);
  await pair('silence-f3:r', silentOld, partner3);

  // The partners keep pinging, as a running page does.
  const beat = setInterval(() => {
    for (const ws of [partner1, partner2, partner3, living]) { try { ws.send(JSON.stringify({ type: 'ping' })); } catch {} }
  }, 300);
  frozen.send(JSON.stringify({ type: 'ping' })); // once — then the page freezes

  const left1 = await waitFor(partner1, (m) => m.type === 'peer_left' && m.room === 'silence-f1:r', SILENCE_MS + 6 * TICK_MS + 1000);
  ok(!!left1, 'F1 partner sees peer_left for the frozen line');
  await sleep(200);
  ok(frozen._closed, 'F1 the frozen line is closed');
  await sleep(SILENCE_MS);
  ok(!partner2._msgs.some((m) => m.type === 'peer_left'), 'F2 a pinging line stays');
  ok(!living._closed, 'F2 the pinging line is open');
  ok(!partner3._msgs.some((m) => m.type === 'peer_left'), 'F3 a line that never pinged stays');
  ok(!silentOld._closed, 'F3 that line is open');
  ok(out.join('').includes('[ws] app silent'), 'F4 the server logs „app silent"');
  clearInterval(beat);
  for (const ws of [frozen, partner1, living, partner2, silentOld, partner3]) { try { ws.close(); } catch {} }
} catch (err) {
  failed++;
  console.error(err);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}
if (failed) { console.error(`FAIL ${failed}`); console.error(out.join('').slice(-3000)); process.exit(1); }
console.log('PASS app-silence');
process.exit(0);
