// 5207h — a wake-up over the proven line (`push_wakeup` frame).
//
// A locked phone cannot sign with its device key, but its line stands on the
// kept proof. The frame's sender is the line's proven identity; the frame
// itself proves nothing. What must hold:
//   1. A proven line wakes a target: `push_wakeup_result` 200, under its `req`.
//   2. A line without a login gets 403 — no wake-up without a proof.
//   3. A proven line cannot speak for another device: device_id ≠ line → 403.
//   4. No target → 400.
//   5. The frame and the signed request share ONE pot per sender: 3 signed
//      message wakes + 3 frames → the 6th is 429 (5 a minute).
//   6. The silent kinds keep their own pot on the frame too: a `revoke` frame
//      still passes after the message pot is full.
//
// Run: node signaling-server/push-wakeup-line.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentityWide, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { skipWithoutServerDeps } from './test-server-deps.mjs';

skipWithoutServerDeps('push-wakeup-line');

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('push-wakeup-line-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(b.toString()));
child.stderr.on('data', (b) => childOutput.push(b.toString()));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server exited at start (code=${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function signedWake(sender, targetId, kind = 'message') {
  const timestamp = new Date().toISOString();
  const fields = [sender.id, targetId, timestamp, kind, '0', '0'];
  const body = {
    device_id: sender.id, target_device_id: targetId, kind, public_key_jwk: sender.jwk, sig_v: 2,
    signature: await sign(sender, `aregoland/push-wakeup/v2|${fields.join('|')}`), timestamp,
  };
  const r = await fetch(`${BASE}/push/wakeup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.status;
}
let reqNo = 0;
function frameWake(ws, body) {
  const req = `r${++reqNo}`;
  return new Promise((res, rej) => {
    const t = setTimeout(() => { ws.off('message', on); rej(new Error(`no push_wakeup_result for ${req}`)); }, 5000);
    const on = (m) => {
      let msg;
      try { msg = JSON.parse(m.toString()); } catch { return; }
      if (msg.type !== 'push_wakeup_result' || msg.req !== req) return;
      clearTimeout(t); ws.off('message', on); res(msg.status);
    };
    ws.on('message', on);
    ws.send(JSON.stringify({ type: 'push_wakeup', req, ...body }));
  });
}

let failed = false;
const lines = [];
try {
  await waitForReady();
  const phone = await makeIdentityWide();
  const target = await makeIdentityWide();
  const other = await makeIdentityWide();
  const line = await online(TEST_PORT, phone);
  lines.push(line);

  // 1) proven line
  assertEq(await frameWake(line, { device_id: phone.id, target_device_id: target.id, kind: 'message' }), 200, '1 proven line wakes');

  // 2) no login on the line
  const bare = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
  await new Promise((r, j) => { bare.once('open', r); bare.once('error', j); });
  lines.push(bare);
  assertEq(await frameWake(bare, { device_id: phone.id, target_device_id: target.id, kind: 'message' }), 403, '2 line without login refused');

  // 3) another device's name
  assertEq(await frameWake(line, { device_id: other.id, target_device_id: target.id, kind: 'message' }), 403, '3 foreign sender refused');

  // 4) no target
  assertEq(await frameWake(line, { device_id: phone.id, kind: 'message' }), 400, '4 no target');

  // 5) one pot: 1 frame above + 3 signed + 1 frame = 5, the next is 429
  for (let i = 0; i < 3; i++) assertEq(await signedWake(phone, target.id), 200, `5 signed wake ${i + 1}`);
  assertEq(await frameWake(line, { device_id: phone.id, target_device_id: target.id, kind: 'file' }), 200, '5 frame wake 5th');
  assertEq(await frameWake(line, { device_id: phone.id, target_device_id: target.id, kind: 'message' }), 429, '5 frame wake 6th over the pot');
  assertEq(await signedWake(phone, target.id), 429, '5 signed wake after the frames over the pot');

  // 6) silent pot apart
  assertEq(await frameWake(line, { device_id: phone.id, target_device_id: target.id, kind: 'revoke' }), 200, '6 silent revoke frame passes');
  console.log('PASS push-wakeup-line');
} catch (err) {
  failed = true;
  console.error(err?.message ?? err);
  console.error(childOutput.join('').slice(-3000));
} finally {
  for (const l of lines) { try { l.close(); } catch {} }
  child.kill('SIGTERM');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
process.exit(failed ? 1 : 0);
