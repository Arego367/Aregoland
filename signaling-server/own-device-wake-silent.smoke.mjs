// Smoke test 3495 — my own message does not ring my other device.
//
// Aras wrote in a group on the Windows app, and his Android phone showed
// „Neue Nachricht"; tapping it opened the Menschen tile. The group fan-out
// addresses members by the person's entry — his entry was the phone — so the
// Windows app woke the phone for his own message. Nothing new arrived there
// (the message came through the own-device mirror and was already filed), so
// the notice could only fall back to the list.
//
// The bolt sits at the token lookup of `/push/wakeup`, like the ban (1197): a
// wake from another device of the SAME account finds no tokens for the kinds
// that show a notice. The silent kinds (`revoke`, `deliver`) still wake.
//
// Checked:
//   1. PC → own phone, kind `message` → no push.
//   2. PC → own phone, kind `moment` → no push (every visible kind, not only chat).
//   3. PC → own phone, kind `revoke` (silent) → the push goes out.
//   4. A stranger → the phone, kind `message` → the push goes out.
//   5. The answer to the PC is byte-equal to the stranger's (nothing to measure).
//   6. The self-test (`test: true`, device == target) still reaches the phone.
//   7. 5562: the account's Nest (role `storage`) → own phone, kind `nest` → the
//      push goes out (the Nest wakes its owner; not hushed like a visible kind).
//   8. 5562: a stranger → the phone, kind `nest` → refused 403
//      `not_own_device`, no push (a Nest wakes only its own account).
//
// CROSS-CHECKED: with `ownDeviceWake` taken out of the token lookup, 1 and 2 go
// red with pushes=1 (and 4+5 with them, it compares against 1's answer); 3 and 6
// stay green. 5562: with the `nest` refusal in pushWakeupAfterProof taken out,
// 8 goes red (200, pushes=1); 7 stays green.
//
// Run: node signaling-server/own-device-wake-silent.smoke.mjs

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { subtle, createECDH, randomBytes } from 'crypto';
import { makeIdentityWide, signIdentityLink, signStorageLink, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('own-device-wake-silent-smoke.db');
const TEST_PORT = await smokePort();
const MOCK_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

// The local push endpoint counts what arrives — whether, not what.
const arrivals = [];
const mock = createServer((req, res) => {
  req.resume();
  req.on('end', () => { arrivals.push(req.url); res.writeHead(201); res.end(); });
});

async function pushesWithin(fn, ms = 800) {
  arrivals.length = 0;
  const out = await fn();
  await new Promise((r) => setTimeout(r, ms));
  return { ...out, pushes: arrivals.length };
}

async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function registerPush(id) {
  const ua = createECDH('prime256v1'); ua.generateKeys();
  const token = JSON.stringify({
    endpoint: `http://127.0.0.1:${MOCK_PORT}/push/${id.id}`,
    keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  });
  const timestamp = Date.now();
  const signature = await signCanonical(id.priv, pushSignedStringV2('push-register', [id.id, 'webpush', timestamp, token]));
  return post('/push/register', { device_id: id.id, token, provider: 'webpush', signature, timestamp, sig_v: 2, public_key_jwk: id.jwk });
}

async function wakeup(sender, targetId, kind = 'message', extra = {}) {
  const timestamp = Date.now();
  const signature = await signCanonical(sender.priv, pushSignedStringV2('push-wakeup',
    [sender.id, targetId, timestamp, kind, extra.test === true ? '1' : '0', 0]));
  return post('/push/wakeup', {
    device_id: sender.id, target_device_id: targetId, signature, timestamp, sig_v: 2,
    kind, public_key_jwk: sender.jwk, ...extra,
  });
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

  await new Promise((r) => mock.listen(MOCK_PORT, r));
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const HASH = 'eudi-hash-3495-own-device-wake';
    const phone = await makeIdentityWide();    // the person's entry in the group
    const pc = await makeIdentityWide();       // the Windows app of the same person
    const stranger = await makeIdentityWide(); // another member of the group
    const nest = await makeIdentityWide();     // 5562: the person's Nest

    await check('phone and PC linked under one account', async () => {
      assertEq((await post('/identity/link', await signIdentityLink(phone, HASH, { device_name: 'Handy' }))).status, 200, 'phone');
      assertEq((await post('/identity/link', await signIdentityLink(pc, HASH, { device_name: 'PC' }))).status, 200, 'pc');
      assertEq((await post('/identity/link', await signStorageLink(nest, HASH, phone, { device_name: 'Nest' }))).status, 200, 'nest');
    });
    await check('phone registered for wakes', async () => {
      const { status, data } = await registerPush(phone);
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
    });

    let ownAnswer = null;
    await check('1 PC → own phone, message: no push', async () => {
      const { status, data, pushes } = await pushesWithin(() => wakeup(pc, phone.id, 'message'));
      assertEq(status, 200, 'status');
      assertEq(pushes, 0, 'pushes');
      ownAnswer = JSON.stringify(data);
    });
    await check('2 PC → own phone, moment: no push', async () => {
      const { status, pushes } = await pushesWithin(() => wakeup(pc, phone.id, 'moment'));
      assertEq(status, 200, 'status');
      assertEq(pushes, 0, 'pushes');
    });
    await check('3 PC → own phone, revoke (silent): the push goes out', async () => {
      const { status, pushes } = await pushesWithin(() => wakeup(pc, phone.id, 'revoke'));
      assertEq(status, 200, 'status');
      assertEq(pushes, 1, 'pushes');
    });
    await check('4+5 stranger → phone, message: the push goes out, same answer as the PC got', async () => {
      const { status, data, pushes } = await pushesWithin(() => wakeup(stranger, phone.id, 'message'));
      assertEq(status, 200, 'status');
      assertEq(pushes, 1, 'pushes');
      assertEq(JSON.stringify(data), ownAnswer, 'answer body');
    });
    await check('6 the self-test still reaches the phone', async () => {
      const { status, data, pushes } = await pushesWithin(() => wakeup(phone, phone.id, 'message', { test: true }));
      assertEq(status, 200, 'status');
      assertEq(data.reason, undefined, 'reason');
      assertEq(pushes, 1, 'pushes');
    });
    await check('7 own Nest → own phone, nest: the push goes out', async () => {
      const { status, pushes } = await pushesWithin(() => wakeup(nest, phone.id, 'nest'));
      assertEq(status, 200, 'status');
      assertEq(pushes, 1, 'pushes');
    });
    await check('8 stranger → phone, nest: refused, no push', async () => {
      const { status, data, pushes } = await pushesWithin(() => wakeup(stranger, phone.id, 'nest'));
      assertEq(status, 403, 'status');
      assertEq(data.error, 'not_own_device', 'error');
      assertEq(pushes, 0, 'pushes');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    child.kill('SIGTERM');
    mock.close();
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
