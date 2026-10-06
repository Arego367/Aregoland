// Smoke-Test 2955 — the WS ownership proof is bound to its line.
//
// Before 2955 the `auth` proof was a signature over `<id>auth<ts>`: a captured
// frame verified on any line for five minutes, with any `frame_key`. Now a
// line asks for a nonce (`auth_challenge_request` → `auth_challenge`), signs
// `aregoland/ws-auth/v2|<id>|<ts>|<nonce>|<frame_key>` and sends `auth_v: 2`
// (server.js auth handler, client `getLineAuthProof` in ownership-proof.ts).
// Checked:
//   1. The bound proof on its own line → auth_ok proven:true.
//   2. The same frame replayed on a second line that asked its own nonce →
//      proven:false.
//   3. The same frame on a line that never asked → proven:false.
//   4. The frame_key swapped after signing → proven:false.
//   5. The nonce is used up: a v2 proof for a nonce the line had before a
//      fresh request → proven:false.
//   6. The challenge is asked, not pushed: a line that never asks gets no
//      frame from the server before its own first frame.
//   7. Legacy window: the old `<id>auth<ts>` still proves.
//
// Lauf: node signaling-server/ws-auth-binding.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('ws-auth-binding-smoke.db');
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
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(b.toString()));
child.stderr.on('data', (b) => childOutput.push(b.toString()));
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
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

const lines = [];
async function openLine() {
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  lines.push(ws);
  return ws;
}
/** The next frame of `type` on `ws` (or null after `ms`). */
function nextFrame(ws, type, ms = 3000) {
  return new Promise((res) => {
    const t = setTimeout(() => { ws.off('message', on); res(null); }, ms);
    const on = (m) => {
      let msg;
      try { msg = JSON.parse(m.toString()); } catch { return; }
      if (type && msg.type !== type) return;
      clearTimeout(t); ws.off('message', on); res(msg);
    };
    ws.on('message', on);
  });
}
async function askNonce(ws) {
  const answer = nextFrame(ws, 'auth_challenge');
  ws.send(JSON.stringify({ type: 'auth_challenge_request' }));
  const msg = await answer;
  if (!msg?.nonce) throw new Error('no auth_challenge');
  return msg.nonce;
}
const frameKey = () => webcrypto.getRandomValues(new Uint8Array(32)).reduce((s, b) => s + b.toString(16).padStart(2, '0'), '');
async function v2Auth(ident, nonce, fk) {
  const timestamp = Date.now().toString();
  const signature = await sign(ident, `aregoland/ws-auth/v2|${ident.id}|${timestamp}|${nonce}|${fk}`);
  return { type: 'auth', deviceId: ident.id, publicKeyJwk: ident.jwk, signature, timestamp, auth_v: 2, frame_key: fk };
}
/** Sends `frame` as `auth` on `ws`; answers auth_ok.proven. */
async function proven(ws, frame) {
  const answer = nextFrame(ws, 'auth_ok', 5000);
  ws.send(JSON.stringify(frame));
  const msg = await answer;
  if (!msg) throw new Error('no auth_ok');
  return msg.proven === true;
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // 1) Own line.
  const me = await makeIdentity();
  const a = await openLine();
  const fk = frameKey();
  const frame = await v2Auth(me, await askNonce(a), fk);
  assertEq(await proven(a, frame), true, '1 v2 proof on its own line → proven');

  // 2) Replayed on another line that asked its own nonce.
  const b = await openLine();
  await askNonce(b);
  assertEq(await proven(b, frame), false, '2 same frame on another line (own nonce) → not proven');

  // 3) Replayed on a line that never asked.
  const c = await openLine();
  assertEq(await proven(c, frame), false, '3 same frame on a line without nonce → not proven');

  // 4) frame_key swapped after signing.
  {
    const d = await openLine();
    const f = await v2Auth(me, await askNonce(d), fk);
    assertEq(await proven(d, { ...f, frame_key: frameKey() }), false, '4 frame_key swapped → not proven');
  }

  // 5) A fresh request replaces the nonce: the older one no longer proves.
  {
    const e = await openLine();
    const old = await askNonce(e);
    await askNonce(e);
    assertEq(await proven(e, await v2Auth(me, old, fk)), false, '5 superseded nonce → not proven');
  }

  // 6) Asked, not pushed: nothing arrives on a quiet line.
  {
    const q = await openLine();
    const unsolicited = await nextFrame(q, null, 800);
    assertEq(unsolicited, null, '6 no frame before the line speaks');
  }

  // 7) Legacy window.
  {
    const l = await openLine();
    const timestamp = Date.now().toString();
    const signature = await sign(me, me.id + 'auth' + timestamp);
    assertEq(await proven(l, { type: 'auth', deviceId: me.id, publicKeyJwk: me.jwk, signature, timestamp }), true,
      '7 legacy <id>auth<ts> still proves (window)');
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const l of childOutput.slice(-20)) console.error(l.trimEnd());
} finally {
  for (const ws of lines) { try { ws.close(); } catch {} }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
