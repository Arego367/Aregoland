// Smoke test for 2912c — one bad request or frame must not end the process.
//
// Two crashes the audit 2912b reproduced on a throw-away instance:
//   1. a WebSocket text frame `null` (`JSON.parse` gives null, `msg.type`
//      threw inside the async handler → unhandled rejection → Node exits);
//   2. a URL with malformed percent-encoding (`/sym-pairing/%E0%A4%A`):
//      `decodeURIComponent` threw URIError out of the async HTTP handler.
//   3. (2912v) a request target `//[` or a Host header `a b`: `new URL(req.url,
//      "http://" + Host)` on the GET path of /child-settings threw
//      ERR_INVALID_URL for EVERY GET that fell that far. Now 400 bad_request.
// Neither needs a login. After every attack the server must still answer
// /api/health; malformed path segments get 400.
//
// Also checks the Web-Push endpoint allowlist (same cover sheet): only https
// push-service hosts pass, nothing internal.
//
// Run: `node signaling-server/crash-guard.smoke.mjs`.

import { spawn } from 'child_process';
import { connect } from 'net';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('crash-guard-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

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

async function healthy() {
  const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
  assertEq(r.status, 200, 'health');
}

// A raw HTTP/1.1 request — fetch would normalise the target and the Host header.
function rawRequest(head) {
  return new Promise((done, fail) => {
    const sock = connect(Number(TEST_PORT), '127.0.0.1');
    let data = '';
    const timer = setTimeout(() => { sock.destroy(); done(data); }, 3000);
    sock.on('connect', () => sock.write(head));
    sock.on('data', (b) => { data += b.toString(); });
    sock.on('end', () => { clearTimeout(timer); done(data); });
    sock.on('close', () => { clearTimeout(timer); done(data); });
    sock.on('error', (e) => { clearTimeout(timer); fail(e); });
  });
}

function sendFrames(frames) {
  return new Promise((done, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
    const timer = setTimeout(() => { try { ws.close(); } catch {} done(); }, 1500);
    ws.on('open', () => {
      for (const f of frames) ws.send(f);
      // Give the server a moment to handle them before the health check.
      setTimeout(() => { clearTimeout(timer); try { ws.close(); } catch {} done(); }, 500);
    });
    ws.on('error', (e) => { clearTimeout(timer); fail(e); });
  });
}

async function run() {
  const { isAllowedPushEndpoint } = await import('./web-push.js');

  await check('push allowlist: known push services pass', async () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
      'https://web.push.apple.com/abc',
    ]) assertEq(isAllowedPushEndpoint(url), true, url);
  });

  await check('push allowlist: internal and non-https targets are refused', async () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://evil.example/?fcm.googleapis.com',
      'https://user:pw@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'not a url',
    ]) assertEq(isAllowedPushEndpoint(url), false, url);
  });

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
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    await check('WS frames null / number / string / array do not end the process', async () => {
      await sendFrames(['null', '5', '"x"', '[]', 'true', '{"type":null}']);
      if (childExit) throw new Error(`server exited (code=${childExit.code})`);
      await healthy();
    });

    for (const path of [
      '/sym-pairing/%E0%A4%A',
      '/spaces/%E0/subscription',
      '/space-call/%E0/info',
      '/contact-request/%E0',
    ]) {
      for (const method of ['GET', 'POST']) {
        await check(`${method} ${path} → 4xx, process lives`, async () => {
          const r = await fetch(`${BASE}${path}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            ...(method === 'POST' ? { body: '{}' } : {}),
            signal: AbortSignal.timeout(3000),
          });
          if (r.status < 400 || r.status >= 500) throw new Error(`status ${r.status}`);
          if (childExit) throw new Error(`server exited (code=${childExit.code})`);
          await healthy();
        });
      }
    }

    await check('POST /sym-pairing/%E0%A4%A answers 400 bad_request', async () => {
      const r = await fetch(`${BASE}/sym-pairing/%E0%A4%A`, { method: 'POST', body: '{}' });
      assertEq(r.status, 400, 'status');
      assertEq((await r.json().catch(() => ({}))).error, 'bad_request', 'error');
    });

    // 2912ca: routes that decode inside their own try/catch answered 500
    // (`/whoami/%E0`); the path is now checked once before any handler.
    for (const path of [
      '/whoami/%E0',
      '/join-requests/mine/%E0',
      '/space-url-active/%E0',
      '/spaces/%E0/calendar-feed',
      '/account/export/%E0',
      '/child-settings/export/%E0',
      '/child-settings/%E0',
    ]) {
      await check(`GET ${path} answers 400 bad_request (2912ca)`, async () => {
        const r = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(3000) });
        assertEq(r.status, 400, 'status');
        assertEq((await r.json().catch(() => ({}))).error, 'bad_request', 'error');
      });
    }

    // The Host header is no longer part of the parse, so `a b` is an ordinary
    // unknown path (404) — what counts is: no 5xx, the process lives.
    for (const [label, head, ok] of [
      ['GET //[ → 400', 'GET //[ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n', (st) => st === 400],
      ['GET with Host "a b" → 4xx', 'GET /nothing-here HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n', (st) => st >= 400 && st < 500],
    ]) {
      await check(`${label}, process lives (2912v)`, async () => {
        const answer = await rawRequest(head);
        const status = Number((answer.match(/^HTTP\/1\.1 (\d{3})/) || [])[1]);
        if (!ok(status)) throw new Error(`status ${status || '(none)'}: ${answer.slice(0, 80)}`);
        if (childExit) throw new Error(`server exited (code=${childExit.code})`);
        await healthy();
      });
    }
  } catch (err) {
    checksFail++;
    console.error('\n' + (err?.message || err));
  } finally {
    if (checksFail) for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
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
