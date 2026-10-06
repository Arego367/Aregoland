// Smoke-Test 2955 — WebAuthn assertions are fully verified.
//
// Before 2955 `verifyWebAuthnAssertion` checked only clientData.type, the
// challenge and the signature. Now also: the origin in clientDataJSON is one of
// the app's origins, rpIdHash is SHA-256 of exactly that origin's hostname
// (the app's RP id is the page hostname), the user-present flag is set, and
// the assertion was not made in a cross-origin frame. Driven over a real signed route (/push/cancel, v2 string) with a
// `WA1:` signature per case (test-webauthn.mjs).
//
// Lauf: node signaling-server/webauthn-assertion.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { webauthnSign, WEBAUTHN_CASES } from './test-webauthn.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('webauthn-assertion-smoke.db');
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

let failed = false;
try {
  await waitForReady();
  console.log('server ready');
  for (const [label, opts, accepted] of WEBAUTHN_CASES) {
    // Fresh caller per case: /push/cancel has no rate pot, but a clean slate
    // keeps each case on its own.
    const caller = await makeIdentity();
    const target = await makeIdentity();
    const room = 'room-2955-wa';
    const timestamp = new Date().toISOString();
    const signature = await webauthnSign(caller, `aregoland/push-cancel/v2|${caller.id}|${target.id}|${room}|${timestamp}`, opts);
    const r = await fetch(`${BASE}/push/cancel`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: caller.id, target_device_id: target.id, room, signature, timestamp, sig_v: 2, public_key_jwk: caller.jwk }),
    });
    const want = accepted ? 200 : 403;
    if (r.status !== want) throw new Error(`FAIL ${label}: expected ${want}, got ${r.status}`);
    console.log(`  ok: ${label} → ${r.status}`);
  }
  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const l of childOutput.slice(-20)) console.error(l.trimEnd());
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
