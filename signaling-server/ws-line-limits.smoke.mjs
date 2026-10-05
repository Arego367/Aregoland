// Per-line limits of the WebSocket handler (2912v, round-2 audit part 7).
//
// THE HOLE: any connection, without `auth`, could `join` an unlimited number
// of rooms without a known prefix (no proof needed there), and nothing metered
// its frames — one socket pumping `join` frames grew the room tables until the
// container ran out of memory for everyone. Refused joins also left an empty
// room cell behind each time.
//
// Checked:
//   1. An anonymous line gets 256 rooms; the 257th → `join_rejected`
//      `too_many_rooms`. The server lives on.
//   2. A refused join (house room without a session) leaves no room cell
//      behind — measured indirectly: a fresh line still joins its own rooms.
//   3. A frame flood (far above the bucket) closes the line with 1008; a
//      normal line beside it keeps working.
//
// Run: node signaling-server/ws-line-limits.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('ws-line-limits-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function openLine() {
  return new Promise((done, fail) => {
    const ws = new WebSocket(WS_URL);
    const log = [];
    let closeCode = null;
    ws.on('message', (raw) => { try { log.push(JSON.parse(raw.toString())); } catch {} });
    ws.on('close', (code) => { closeCode = code; });
    ws.on('error', () => {});
    ws.on('open', () => done({ ws, log, closed: () => closeCode, send: (o) => ws.send(JSON.stringify(o)) }));
    setTimeout(() => fail(new Error('ws open timeout')), 3000);
  });
}

async function healthy() {
  const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
  assertEq(r.status, 200, 'health');
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  try {
    const deadline = Date.now() + 8000;
    let ready = false;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`server ended at start (code=${childExit.code})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await sleep(100);
    }
    if (!ready) throw new Error('server not ready');

    await check('1. anonymous line: 256 rooms, the 257th → too_many_rooms', async () => {
      const line = await openLine();
      for (let i = 0; i < 257; i++) line.send({ type: 'join', room: `x-limit-${i}` });
      await sleep(800);
      const joined = line.log.filter((m) => m.type === 'joined').length;
      const refused = line.log.filter((m) => m.type === 'join_rejected' && m.reason === 'too_many_rooms');
      assertEq(joined, 256, 'joined');
      assertEq(refused.length, 1, 'refused');
      assertEq(refused[0].room, 'x-limit-256', 'refused room');
      line.ws.close();
      await healthy();
    });

    await check('2. refused house joins leave no cell; a fresh line still joins', async () => {
      const line = await openLine();
      for (let i = 0; i < 50; i++) line.send({ type: 'join', room: `space-meta:nohouse-${i}` });
      await sleep(400);
      const other = await openLine();
      other.send({ type: 'join', room: 'x-fresh-room' });
      await sleep(300);
      assertEq(other.log.some((m) => m.type === 'joined'), true, 'fresh join');
      line.ws.close(); other.ws.close();
      await healthy();
    });

    await check('3. frame flood closes the line with 1008; a normal line keeps working', async () => {
      const calm = await openLine();
      const flood = await openLine();
      for (let i = 0; i < 3000; i++) flood.send({ type: 'ping' });
      await sleep(800);
      assertEq(flood.closed(), 1008, 'flood close code');
      calm.send({ type: 'ping' });
      await sleep(200);
      assertEq(calm.log.some((m) => m.type === 'pong'), true, 'calm pong');
      calm.ws.close();
      if (childExit) throw new Error('server exited');
      await healthy();
    });
  } catch (err) {
    checksFail++;
    console.error('\n' + (err?.message || err));
  } finally {
    if (checksFail) for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    child.kill('SIGTERM');
    await sleep(200);
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
