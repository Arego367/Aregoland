// Smoke-Test 2955 — route-bound request signatures (v2) on the push family.
//
// Before 2955 /push/call, /push/cancel, /push/reject and /push/accept signed
// the same string, /push/wakeup and /push/sync-wakeup likewise, and the
// wake-up `kind`/`test`/`delay_ms` stood beside the signature. Checked here:
//   1. Every route accepts its own v2 signature.
//   2. A v2 signature made for route A is refused on route B (403
//      invalid_signature) — for every pair that shares fields.
//   3. Wake-up: a v2 signature over kind 'message' does not carry kind
//      'revoke'; test and delay_ms are bound the same way.
//   3g. 3509p: the group ring's `kind` is bound to the push-call signature.
//   4. 2955br: the old unprefixed strings (no `sig_v: 2`) are refused — 403
//      invalid_signature; a v2 self-test with a delay is still scheduled (4d),
//      and no legacy push line appears in the log (4e).
//
//   (also /push/register, which signed `device_id + token + timestamp`.)
// Format (`pushSignedStringV2` in server.js and push-wakeup.ts):
//   aregoland/<route>/v2|<field>|<field>|…   with `sig_v: 2` in the body.
//
// Lauf: node signaling-server/signed-request-domain.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('signed-request-domain-smoke.db');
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
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

// Fresh identity per case: the push routes keep per-sender rate pots (5/min).
const fresh = () => makeIdentity();
const ts = () => new Date().toISOString();
const v2 = (route, fields) => `aregoland/${route}/v2|${fields.map(String).join('|')}`;

// Route → { route name, path, v2 fields, body }.
const room = 'room-2955';
const ROUTES = {
  pushRegister: {
    route: 'push-register', path: '/push/register',
    // The target id stands in as the token.
    fields: (c, t, timestamp) => [c.id, 'fcm', timestamp, t],
    body: (c, t, timestamp) => ({ device_id: c.id, token: t, provider: 'fcm', timestamp, public_key_jwk: c.jwk }),
  },
  pushCall: {
    route: 'push-call', path: '/push/call',
    fields: (c, t, timestamp) => [c.id, t, room, 'audio', timestamp],
    body: (c, t, timestamp) => ({ device_id: c.id, target_device_id: t, room, callType: 'audio', timestamp, public_key_jwk: c.jwk }),
  },
  pushCancel: {
    route: 'push-cancel', path: '/push/cancel',
    fields: (c, t, timestamp) => [c.id, t, room, timestamp],
    body: (c, t, timestamp) => ({ device_id: c.id, target_device_id: t, room, timestamp, public_key_jwk: c.jwk }),
  },
  pushReject: {
    route: 'push-reject', path: '/push/reject',
    fields: (c, t, timestamp) => [c.id, t, room, timestamp],
    body: (c, t, timestamp) => ({ device_id: c.id, target_device_id: t, room, timestamp, public_key_jwk: c.jwk }),
  },
  pushAccept: {
    route: 'push-accept', path: '/push/accept',
    fields: (c, t, timestamp) => [c.id, t, room, timestamp],
    body: (c, t, timestamp) => ({ device_id: c.id, target_device_id: t, room, timestamp, public_key_jwk: c.jwk }),
  },
  pushWakeup: {
    route: 'push-wakeup', path: '/push/wakeup',
    fields: (c, t, timestamp) => [c.id, t, timestamp, 'message', '0', 0],
    body: (c, t, timestamp) => ({ device_id: c.id, target_device_id: t, kind: 'message', timestamp, public_key_jwk: c.jwk }),
  },
  pushSyncWakeup: {
    route: 'push-sync-wakeup', path: '/push/sync-wakeup',
    fields: (c, t, timestamp) => [c.id, t, timestamp],
    body: (c, t, timestamp) => ({ device_id: c.id, target_device_id: t, timestamp, public_key_jwk: c.jwk }),
  },
  // 2955ch: the reminder set — its legacy string had /push/register's shape.
  pushReminders: {
    route: 'push-reminders', path: '/push/reminders',
    fields: (c, t, timestamp) => [c.id, timestamp, '[]'],
    body: (c, t, timestamp) => ({ device_id: c.id, reminders: '[]', timestamp, public_key_jwk: c.jwk }),
  },
  guardianTargets: {
    route: 'call-guardian-targets', path: '/call/guardian-targets',
    fields: (c, t, timestamp) => [c.id, t, timestamp],
    body: (c, t, timestamp) => ({ device_id: c.id, target_device_id: t, timestamp, public_key_jwk: c.jwk }),
  },
};

// Gives `ident` an FCM token, so a self wake-up reaches the delay branch.
async function withToken(ident) {
  const timestamp = ts();
  const token = `fcm-2955-${ident.id}`;
  const signature = await sign(ident, v2('push-register', [ident.id, 'fcm', timestamp, token]));
  const r = await post('/push/register', { device_id: ident.id, token, provider: 'fcm', timestamp, signature, sig_v: 2, public_key_jwk: ident.jwk });
  assertEq(r.status, 200, 'token registered (v2)');
  return ident;
}

// Signs the fields of route `sendTo` under the NAME of route `signAs`.
async function send(sendTo, signAs) {
  const caller = await fresh();
  const target = await fresh();
  const timestamp = ts();
  const to = ROUTES[sendTo];
  // Only route NAMES differ between a pair: the fields come from `sendTo`, so a
  // refusal can only come from the prefix.
  const fields = to.fields(caller, target.id, timestamp);
  const signature = await sign(caller, v2(ROUTES[signAs].route, fields));
  return post(to.path, { ...to.body(caller, target.id, timestamp), signature, sig_v: 2 });
}

// Accepted means: past the signature. guardian-targets answers a stranger with
// 403 not_authorized, sync-wakeup a foreign target with not_own_device — both
// come after the signature.
function passedSignature(r) {
  return r.status !== 403 || r.json?.error !== 'invalid_signature';
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // 1) Own signature passes on every route.
  for (const name of Object.keys(ROUTES)) {
    const r = await send(name, name);
    assertEq(passedSignature(r) && r.status !== 400, true, `1 ${name} own v2 signature accepted (status ${r.status})`);
  }

  // 2) Every route refuses every other route's signature over the same fields.
  for (const sendTo of Object.keys(ROUTES)) {
    for (const signAs of Object.keys(ROUTES)) {
      if (sendTo === signAs) continue;
      const r = await send(sendTo, signAs);
      assertEq(r.status === 403 && r.json?.error === 'invalid_signature', true, `2 ${signAs} signature on ${ROUTES[sendTo].path} refused`);
    }
  }

  // 3) Wake-up fields are bound. Self-target so the answer is the detailed one.
  async function wake({ signed, sent }) {
    const me = await fresh();
    const timestamp = ts();
    const signature = await sign(me, v2('push-wakeup', [me.id, me.id, timestamp, signed.kind, signed.test, signed.delay]));
    return post('/push/wakeup', {
      device_id: me.id, target_device_id: me.id, kind: sent.kind,
      ...(sent.test ? { test: true } : {}), ...(sent.delay != null ? { delay_ms: sent.delay } : {}),
      signature, timestamp, sig_v: 2, public_key_jwk: me.jwk,
    });
  }
  const okWake = await wake({ signed: { kind: 'revoke', test: 0, delay: 0 }, sent: { kind: 'revoke' } });
  assertEq(okWake.status, 200, '3a signed kind revoke, sent revoke → 200');
  const tamperedKind = await wake({ signed: { kind: 'message', test: 0, delay: 0 }, sent: { kind: 'revoke' } });
  assertEq(tamperedKind.status, 403, '3b signed kind message, sent revoke → 403');
  const tamperedTest = await wake({ signed: { kind: 'message', test: 0, delay: 0 }, sent: { kind: 'message', test: true, delay: 0 } });
  assertEq(tamperedTest.status, 403, '3c test flag added after signing → 403');
  const okTest = await wake({ signed: { kind: 'message', test: 1, delay: 0 }, sent: { kind: 'message', test: true, delay: 0 } });
  assertEq(okTest.status, 200, '3d signed test, sent test → 200');
  const tamperedDelay = await wake({ signed: { kind: 'message', test: 1, delay: 0 }, sent: { kind: 'message', test: true, delay: 25000 } });
  assertEq(tamperedDelay.status, 403, '3e delay changed after signing → 403');

  // 3g) 3509p: a group ring's `kind: 'group'` is bound the same way — it
  // changes how the room is blinded, so a relay may neither add nor drop it.
  async function groupCall({ signedGroup, sentGroup }) {
    const caller = await fresh();
    const target = await fresh();
    const timestamp = ts();
    const fields = [caller.id, target.id, room, 'audio', timestamp, ...(signedGroup ? ['group'] : [])];
    const signature = await sign(caller, v2('push-call', fields));
    return post('/push/call', {
      device_id: caller.id, target_device_id: target.id, room, callType: 'audio', timestamp,
      ...(sentGroup ? { kind: 'group' } : {}), signature, sig_v: 2, public_key_jwk: caller.jwk,
    });
  }
  assertEq((await groupCall({ signedGroup: true, sentGroup: true })).status, 200, '3g signed group, sent group → 200');
  assertEq((await groupCall({ signedGroup: false, sentGroup: true })).status, 403, '3h group added to an unsigned-kind call → 403');
  assertEq((await groupCall({ signedGroup: true, sentGroup: false })).status, 403, '3i group dropped from a group-signed call → 403');

  // 4) 2955br: the legacy window is over — the old unprefixed strings (signed
  //    correctly by the right key, just without `sig_v: 2`) are refused.
  {
    const c = await fresh(); const t = await fresh(); const timestamp = ts();
    const signature = await sign(c, c.id + t.id + room + timestamp);
    const r = await post('/push/cancel', { device_id: c.id, target_device_id: t.id, room, signature, timestamp, public_key_jwk: c.jwk });
    assertEq(r.status, 403, '4a legacy cancel string refused');
    assertEq(r.json?.error, 'invalid_signature', '4a legacy cancel error');
  }
  {
    const c = await fresh(); const timestamp = ts();
    const signature = await sign(c, c.id + c.id + timestamp);
    const r = await post('/push/wakeup', { device_id: c.id, target_device_id: c.id, kind: 'message', signature, timestamp, public_key_jwk: c.jwk });
    assertEq(r.status, 403, '4b legacy wake-up string refused');
    assertEq(r.json?.error, 'invalid_signature', '4b legacy wake-up error');
  }
  {
    // A legacy self-test with a delay (the device has a token): refused, and
    // nothing is scheduled.
    const c = await withToken(await fresh()); const timestamp = ts();
    const signature = await sign(c, c.id + c.id + timestamp);
    const r = await post('/push/wakeup', { device_id: c.id, target_device_id: c.id, kind: 'message', test: true, delay_ms: 20000, signature, timestamp, public_key_jwk: c.jwk });
    assertEq(r.status, 403, '4c legacy self-test refused');
    assertEq(r.json?.scheduled, undefined, '4c legacy self-test: nothing scheduled');
  }
  {
    // A v2 self-test with a delay is honoured — the counter-probe to 4c.
    const c = await withToken(await fresh()); const timestamp = ts();
    const signature = await sign(c, v2('push-wakeup', [c.id, c.id, timestamp, 'message', '1', 20000]));
    const r = await post('/push/wakeup', { device_id: c.id, target_device_id: c.id, kind: 'message', test: true, delay_ms: 20000, signature, timestamp, sig_v: 2, public_key_jwk: c.jwk });
    assertEq(r.status === 200 && r.json?.scheduled === true, true, '4d v2 self-test with delay scheduled');
  }
  {
    // 2955ir: a refused legacy request is counted, so a stranded install (an
    // embedded shell with its own bundle) shows in the production log.
    await new Promise((r) => setTimeout(r, 200));
    const out = childOutput.filter(([k]) => k === 'out').map(([, t]) => t).join('');
    assertEq(/\[2955br\] legacy push push-cancel refused: 1 since start/.test(out), true, '4e refused legacy cancel counted in the log');
    assertEq(/\[2955br\] legacy push push-wakeup refused: \d+ since start/.test(out), true, '4f refused legacy wake-up counted in the log');
    assertEq(/\[2955br\] legacy push push-\S+ accepted/.test(out), false, '4g no legacy push accepted');
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
