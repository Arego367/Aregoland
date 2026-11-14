// 3375aa — the APNs wake-up channel of the Apple app, end to end against a
// local HTTP/2 stand-in for Apple (no network, no real key).
//
// Checked:
//   0. A database from before (push_tokens CHECK only fcm/webpush, one fcm
//      row) is rebuilt at start: the Apple providers fit, the fcm row stays.
//   1. /push/register takes provider `apns-dev` with a hex token, refuses a
//      token that is not hex (`invalid_token`); 3407: refuses a malformed wake
//      key (`invalid_wake_key`) and one the signature does not cover.
//   2. A self-test wake-up reaches the stand-in as ONE request to
//      /3/device/<token> with topic eu.aregoland.app, push type alert,
//      priority 10, and a provider token (ES256 JWT) that verifies against
//      the key, with kid = key id and iss = team id.
//   3. The payload is content-free: only `aps`, `_t`, `s` (3407: no `kind`,
//      no `test` in clear); the line is the neutral `wakeup_text_generic`,
//      `mutable-content` set; `s` opens under the registered wake key to the
//      kind and the test mark.
//   4. Apple answers 410 → the row is gone (the next wake-up finds no token).
//   6. 3375cl: a PushKit token (`apns-voip-dev`) registers (hex only); a call
//      to that device goes as ONE voip push (topic eu.aregoland.app.voip,
//      priority 10, expiration 0, payload _t/aps/rn/rt/callType — no room, no
//      id in clear) and no line to its alert token; a cancel follows as
//      `callcancel`; the VoIP providers are no alert providers.
//   5. The module alone: sync is a silent background push (priority 5, no
//      alert), quiet drops the sound, 400 BadDeviceToken counts as gone and
//      another 400 does not, a 403 ExpiredProviderToken renews the JWT, a
//      malformed token never leaves the server, no config → nothing sent;
//      3407: `family`/`guardian` read like `message` (same line, same size of
//      `s`), and without a wake key no kind travels at all.
//
// Run: node signaling-server/apns-push.smoke.mjs

import { spawn } from 'child_process';
import { createServer } from 'node:http2';
import { generateKeyPairSync, verify as cryptoVerify, createDecipheriv, randomBytes } from 'node:crypto';
import { webcrypto } from 'crypto';
import { unlinkSync, existsSync, writeFileSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { dirname, resolve, join } from 'path';
import { makeIdentityWide } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import Database from 'better-sqlite3';
import { sendApns, sendApnsVoip, apnsPayload, apnsVoipPayload, providerToken, isApnsProvider } from './apns.js';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('apns-push-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// 0: a database as it stands before 3375aa
{
  const db = new Database(TEST_DB);
  // Schema generation 2 (376m) — without it the server takes the file for a
  // pre-376m database and drops every table (push-tokens-slim.smoke.mjs).
  db.pragma('user_version = 2');
  db.exec(`CREATE TABLE push_tokens (
    device_id TEXT NOT NULL, token TEXT NOT NULL,
    provider TEXT NOT NULL CHECK(provider IN ('fcm','webpush')),
    updated_at INTEGER NOT NULL, PRIMARY KEY (device_id, token))`);
  db.prepare(`INSERT INTO push_tokens VALUES ('AC-OLD', 'fcm-old', 'fcm', ?)`).run(Date.now());
  db.close();
}

// The key pair Apple would hold the public half of.
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const keyDir = mkdtempSync(join(tmpdir(), 'apns-smoke-'));
const keyPath = join(keyDir, 'AuthKey_TEST.p8');
writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));

// The stand-in: records every request, answers what the test sets next.
const seen = [];
let nextAnswer = { status: 200, body: '' };
const apple = createServer();
apple.on('stream', (stream, headers) => {
  let body = '';
  stream.setEncoding('utf8');
  stream.on('data', (c) => { body += c; });
  stream.on('end', () => {
    seen.push({ headers, body });
    const a = nextAnswer;
    stream.respond({ ':status': a.status, 'content-type': 'application/json' });
    stream.end(a.body);
  });
});
await new Promise((r) => apple.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${apple.address().port}`;

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    APNS_KEY_PATH: keyPath, APNS_KEY_ID: 'KEYID12345', APNS_TEAM_ID: 'TEAM123456', APNS_ORIGIN: ORIGIN,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

let failed = 0;
function check(cond, label) {
  if (cond) console.log(`  ok: ${label}`);
  else { failed++; console.log(`  FAIL: ${label}`); }
}
async function waitForReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (code=${childExit.code})\n${out.join('')}`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
const v2 = (route, fields) => `aregoland/${route}/v2|${fields.map(String).join('|')}`;
const WAKE_KEY = randomBytes(32).toString('base64url');
async function register(identity, token, provider = 'apns-dev', wakeKey = WAKE_KEY) {
  const timestamp = new Date().toISOString();
  return post('/push/register', {
    device_id: identity.id, token, provider, timestamp, sig_v: 2, public_key_jwk: identity.jwk, wake_key: wakeKey,
    signature: await sign(identity, v2('push-register', [identity.id, provider, timestamp, token, wakeKey])),
  });
}
function openSeal(s, key = WAKE_KEY) {
  const raw = Buffer.from(s, 'base64url');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), raw.subarray(0, 12));
  d.setAAD(Buffer.from('aregoland-wake-v1'));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8').trim());
}
async function selfTest(identity, kind) {
  const timestamp = new Date().toISOString();
  return post('/push/wakeup', {
    device_id: identity.id, target_device_id: identity.id, kind, test: true, delay_ms: 0, timestamp, sig_v: 2,
    public_key_jwk: identity.jwk,
    signature: await sign(identity, v2('push-wakeup', [identity.id, identity.id, timestamp, kind, '1', 0])),
  });
}
async function waitSeen(n, ms = 3000) {
  const deadline = Date.now() + ms;
  while (seen.length < n && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  return seen.length >= n;
}
function verifyJwt(jwt) {
  const [h, c, s] = jwt.split('.');
  const ok = cryptoVerify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  return { ok, head: JSON.parse(Buffer.from(h, 'base64url')), claims: JSON.parse(Buffer.from(c, 'base64url')) };
}

try {
  await waitForReady();
  check(out.join('').includes('[apns] key loaded'), 'server loaded the APNs key');
  const me = await makeIdentityWide();
  const token = 'ab'.repeat(32);

  // 0 (the register below fails on the old CHECK if the rebuild did not run)

  // 1
  const bad = await register(me, 'not-a-hex-token');
  check(bad.status === 400 && bad.json?.error === 'invalid_token', `1 non-hex token refused (${bad.status} ${bad.json?.error})`);
  // 3407: the wake key is checked and signed with the rest.
  const badKey = await register(me, token, 'apns-dev', 'too-short');
  check(badKey.status === 400 && badKey.json?.error === 'invalid_wake_key', `1 malformed wake key refused (${badKey.status} ${badKey.json?.error})`);
  {
    const timestamp = new Date().toISOString();
    const swapped = await post('/push/register', {
      device_id: me.id, token, provider: 'apns-dev', timestamp, sig_v: 2, public_key_jwk: me.jwk,
      wake_key: randomBytes(32).toString('base64url'),
      signature: await sign(me, v2('push-register', [me.id, 'apns-dev', timestamp, token])),
    });
    check(swapped.status === 403, `1 a wake key outside the signature is refused (${swapped.status})`);
  }
  const good = await register(me, token);
  check(good.status === 200, `1 apns-dev token registered (${good.status} ${JSON.stringify(good.json)})`);
  {
    const db = new Database(TEST_DB, { readonly: true });
    const sql = db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'push_tokens'`).get()?.sql || '';
    const old = db.prepare(`SELECT provider FROM push_tokens WHERE device_id = 'AC-OLD'`).get();
    db.close();
    check(/'apns-dev'/.test(sql), '0 the old table was rebuilt with the Apple providers');
    check(old?.provider === 'fcm', '0 the old fcm row is kept');
  }

  // 2 + 3
  const w = await selfTest(me, 'message');
  check(w.status === 200, `2 self-test wake-up accepted (${w.status})`);
  check(await waitSeen(1), '2 the stand-in got a request');
  const req = seen[0];
  check(req?.headers[':path'] === `/3/device/${token}`, '2 path /3/device/<token>');
  check(req?.headers['apns-topic'] === 'eu.aregoland.app', '2 topic eu.aregoland.app');
  check(req?.headers['apns-push-type'] === 'alert' && req?.headers['apns-priority'] === '10', '2 alert, priority 10');
  const jwt = verifyJwt(String(req?.headers.authorization || '').replace(/^bearer /, ''));
  check(jwt.ok && jwt.head.alg === 'ES256' && jwt.head.kid === 'KEYID12345' && jwt.claims.iss === 'TEAM123456', '2 provider token verifies (ES256, kid, iss)');
  const body = JSON.parse(req?.body || '{}');
  check(Object.keys(body).sort().join(',') === '_t,aps,s', `3 payload keys only aps/_t/s (${Object.keys(body)})`);
  check(body.aps?.alert?.['loc-key'] === 'wakeup_text_generic' && body.aps?.['mutable-content'] === 1, '3 line is the neutral loc-key, mutable-content set');
  check(body.aps?.['content-available'] === 1, '3 the message line also wakes the app in the background (4892d)');
  const inner = openSeal(body.s);
  check(inner.k === 'message' && inner.t === 1, `3 s opens to the kind and the test mark (${JSON.stringify(inner)})`);
  check(!JSON.stringify(body).includes(me.id), '3 no device id in the payload');

  // 4
  nextAnswer = { status: 410, body: JSON.stringify({ reason: 'Unregistered' }) };
  await selfTest(me, 'message');
  await waitSeen(2);
  await new Promise((r) => setTimeout(r, 200));
  nextAnswer = { status: 200, body: '' };
  const after = await selfTest(me, 'message');
  await new Promise((r) => setTimeout(r, 300));
  check(seen.length === 2, `4 after 410 nothing is sent any more (${seen.length} requests)`);
  check(after.json?.reason === 'no_tokens' || after.json?.pushed === 0, `4 the row is gone (${JSON.stringify(after.json)})`);

  // 5 — the module alone
  const sync = apnsPayload({ kind: 'sync' });
  check(sync.pushType === 'background' && sync.priority === '5' && !sync.body.aps.alert && sync.body.aps['content-available'] === 1, '5 sync is a silent background push');
  check(apnsPayload({ kind: 'message', quiet: true }).body.aps.sound === undefined && apnsPayload({ kind: 'message' }).body.aps.sound === 'default', '5 quiet drops the sound');
  {
    const msg = apnsPayload({ kind: 'message', wakeKey: WAKE_KEY });
    const grd = apnsPayload({ kind: 'guardian', wakeKey: WAKE_KEY });
    const fam = apnsPayload({ kind: 'family', wakeKey: WAKE_KEY, quiet: true });
    check([msg, grd, fam].every((p) => p.body.aps.alert['loc-key'] === 'wakeup_text_generic' && !('kind' in p.body)), '5 family/guardian carry the neutral line, no kind');
    check(msg.body.s.length === grd.body.s.length && grd.body.s.length === fam.body.s.length, '5 s is the same size for every kind');
    check(openSeal(grd.body.s).k === 'guardian' && openSeal(fam.body.s).q === 1, '5 s opens to guardian / family+quiet');
    const keyless = apnsPayload({ kind: 'family' });
    check(!JSON.stringify(keyless.body).includes('family') && !('s' in keyless.body), '5 without a wake key no kind travels');
    check(!('kind' in sync.body), '5 a background wake carries no kind');
    // 4892d: a message line also wakes the app in the background, with the blinded pair room.
    const withRoom = apnsPayload({ kind: 'message', wakeKey: WAKE_KEY, room: { rn: 'NONCE', rt: 'TAG' } });
    check(withRoom.body.aps['content-available'] === 1 && withRoom.pushType === 'alert', '5 a message line carries content-available');
    check(withRoom.body.rn === 'NONCE' && withRoom.body.rt === 'TAG', '5 the blinded pair room travels as rn/rt');
    check(!('rn' in msg.body) && !('rt' in msg.body), '5 no room, no rn/rt');
    check(apnsPayload({ kind: 'call' }).body.aps['content-available'] === undefined, '5 a call line stays without content-available (PushKit wakes calls)');
  }
  const cfg = { key: privateKey, keyId: 'K', teamId: 'T', origin: ORIGIN, jwt: null, jwtAt: 0 };
  nextAnswer = { status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) };
  const r400 = await sendApns(cfg, 'apns', token, { kind: 'message' });
  check(r400.gone && !r400.ok, '5 400 BadDeviceToken → gone');
  nextAnswer = { status: 400, body: JSON.stringify({ reason: 'PayloadTooLarge' }) };
  const r400b = await sendApns(cfg, 'apns', token, { kind: 'message' });
  check(!r400b.gone && !r400b.ok, '5 another 400 is not gone');
  const before = providerToken(cfg);
  nextAnswer = { status: 403, body: JSON.stringify({ reason: 'ExpiredProviderToken' }) };
  await sendApns(cfg, 'apns', token, { kind: 'message' });
  check(cfg.jwt === null, '5 403 ExpiredProviderToken drops the provider token');
  check(providerToken(cfg, Math.floor(Date.now() / 1000) + 1) !== before, '5 a fresh one is built after');
  const n = seen.length;
  const malformed = await sendApns(cfg, 'apns', 'zz-not-hex', { kind: 'message' });
  const noCfg = await sendApns(null, 'apns', token, { kind: 'message' });
  check(!malformed.ok && !noCfg.ok && seen.length === n, '5 malformed token / no config → nothing sent');

  // 6 — 3375cl: the PushKit token rings, the alert token of the same device does not
  {
    nextAnswer = { status: 200, body: '' };
    const alertToken = 'ef'.repeat(32);
    const voipToken = 'cd'.repeat(32);
    check((await register(me, alertToken, 'apns-dev')).status === 200, '6 the alert token registered again');
    const badVoip = await register(me, 'not-hex', 'apns-voip-dev');
    check(badVoip.status === 400 && badVoip.json?.error === 'invalid_token', `6 a non-hex PushKit token is refused (${badVoip.status})`);
    check((await register(me, voipToken, 'apns-voip-dev')).status === 200, '6 the PushKit token registered (apns-voip-dev)');
    const caller = await makeIdentityWide();
    const room = 'room-3375cl';
    const callTs = new Date().toISOString();
    const before = seen.length;
    const call = await post('/push/call', {
      device_id: caller.id, target_device_id: me.id, room, callType: 'video', timestamp: callTs, sig_v: 2,
      public_key_jwk: caller.jwk,
      signature: await sign(caller, v2('push-call', [caller.id, me.id, room, 'video', callTs])),
    });
    check(call.status === 200, `6 the call is accepted (${call.status})`);
    await waitSeen(before + 1);
    await new Promise((r) => setTimeout(r, 400));
    const sent = seen.slice(before);
    check(sent.length === 1, `6 exactly one push for the call (${sent.length}) — no line to the alert token besides`);
    const v = sent[0];
    check(v?.headers[':path'] === `/3/device/${voipToken}`, '6 it goes to the PushKit token');
    check(v?.headers['apns-topic'] === 'eu.aregoland.app.voip' && v?.headers['apns-push-type'] === 'voip'
      && v?.headers['apns-priority'] === '10' && v?.headers['apns-expiration'] === '0', '6 topic .voip, push type voip, priority 10, expiration 0');
    const vb = JSON.parse(v?.body || '{}');
    check(Object.keys(vb).sort().join(',') === '_t,aps,callType,rn,rt' && vb._t === 'call' && vb.callType === 'video',
      `6 payload is _t/aps/rn/rt/callType only (${Object.keys(vb)})`);
    check(!JSON.stringify(vb).includes(room) && !JSON.stringify(vb).includes(caller.id) && !JSON.stringify(vb).includes(me.id),
      '6 neither the room nor a device id in clear');

    const cancelTs = new Date().toISOString();
    const before2 = seen.length;
    const cancel = await post('/push/cancel', {
      device_id: caller.id, target_device_id: me.id, room, timestamp: cancelTs, sig_v: 2, public_key_jwk: caller.jwk,
      signature: await sign(caller, v2('push-cancel', [caller.id, me.id, room, cancelTs])),
    });
    check(cancel.status === 200, `6 the cancel is accepted (${cancel.status})`);
    await waitSeen(before2 + 1);
    await new Promise((r) => setTimeout(r, 300));
    const c = seen.slice(before2);
    check(c.length === 1 && c[0].headers[':path'] === `/3/device/${voipToken}` && JSON.parse(c[0].body)._t === 'callcancel',
      `6 the cancel reaches the PushKit token as callcancel, nothing to the alert token (${c.length})`);

    // the module alone
    check(!isApnsProvider('apns-voip') && !isApnsProvider('apns-voip-dev'), '6 the VoIP providers are no alert providers (other wake-ups pass them by)');
    check(apnsVoipPayload({ action: 'reject', rn: 'a', rt: 'b' })._t === 'callreject' && apnsVoipPayload({ action: 'accept', rn: 'a', rt: 'b' })._t === 'callaccept'
      && !('callType' in apnsVoipPayload({ action: 'cancel', rn: 'a', rt: 'b' })), '6 accept/reject/cancel map like sendFcmCall, the type only on the ring');
    const n6 = seen.length;
    const wrong = await sendApnsVoip(cfg, 'apns', voipToken, { action: 'ring', rn: 'a', rt: 'b' });
    check(!wrong.ok && seen.length === n6, '6 sendApnsVoip refuses an alert provider');
  }
} catch (e) {
  failed++;
  console.log('FAIL', e?.message || e);
} finally {
  child.kill('SIGTERM');
  apple.close();
}
console.log(failed ? `apns-push: ${failed} FAILED` : 'apns-push: ALL PASS');
process.exit(failed ? 1 : 0);
