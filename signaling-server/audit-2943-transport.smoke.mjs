// 2943 (B HIGH 5, B MED 8, B LOW 14d/14f, E L13m/L13n) — the transport items.
//
//   1. inbox:<victim>: a non-owner may join and SEND (generic relay), but
//      receives nothing relayed to the victim.
//   2. `update_presence` is metered per line: 5 full watch lists (200 ids) at
//      once, the rest deferred — only the newest deferred one is answered.
//   3. Relay wake-ups: only for a proven sender, at most RELAY_WAKES_PER_SENDER
//      (5) a minute per sender, and quiet once the target's audible pot is used.
//   (4. the line-bound WS `auth`, 6. POST /whoami and 7. WebAuthn origins were
//   built by cover 2955 and are measured in its own runs; 5. went with the
//   people directory, 2952jl.)
//
// Run: node signaling-server/audit-2943-transport.smoke.mjs

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import crypto, { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, makeChildIdentity, signChildLink, signWsAuth, signWhoamiQuery, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('audit-2943-transport.db');
const TEST_PORT = await smokePort();
const MOCK_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// ── Web-push endpoint (RFC 8291 decrypt), as in wakeup-stranger.smoke.mjs ────
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const authSecret = crypto.randomBytes(16);
function decrypt(body) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const serverPub = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const shared = ua.computeSecret(serverPub);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), serverPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const tag = ciphertext.subarray(ciphertext.length - 16);
  const enc = ciphertext.subarray(0, ciphertext.length - 16);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(tag);
  const out = Buffer.concat([d.update(enc), d.final()]);
  return JSON.parse(out.subarray(0, out.length - 1).toString('utf8'));
}
const arrivals = [];
const mock = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    arrivals.push({ target: decodeURIComponent(req.url.split('/').pop()), payload: decrypt(Buffer.concat(chunks)) });
    res.writeHead(201); res.end();
  });
});
const to = (id) => arrivals.filter((a) => a.target === id);

let ok = 0;
let failed = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { failed++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const b64url = (buf) => Buffer.from(buf).toString('base64url');
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms = 4000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (pred()) return true; await settle(25); }
  return pred();
}
function inDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}

async function registerPush(ident) {
  const token = JSON.stringify({
    endpoint: `http://127.0.0.1:${MOCK_PORT}/push/${encodeURIComponent(ident.id)}`,
    keys: { p256dh: b64url(ua.getPublicKey()), auth: b64url(authSecret) },
  });
  const timestamp = new Date().toISOString();
  const signature = await sign(ident, `aregoland/push-register/v2|${ident.id}|webpush|${timestamp}|${token}`);
  return post('/push/register', { device_id: ident.id, token, provider: 'webpush', signature, timestamp, public_key_jwk: ident.jwk, sig_v: 2 });
}

const sockets = [];
/** A raw line that collects every frame. */
async function line() {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch {} });
  const next = (type, ms = 3000) => new Promise((resolve) => {
    const seen = frames.length;
    const t = setInterval(() => {
      const f = frames.slice(seen).find((x) => x.type === type);
      if (f) { clearInterval(t); clearTimeout(to2); resolve(f); }
    }, 10);
    const to2 = setTimeout(() => { clearInterval(t); resolve(null); }, ms);
  });
  return { ws, frames, next, send: (m) => ws.send(JSON.stringify(m)), of: (type) => frames.filter((f) => f.type === type) };
}
async function challenge(l) {
  const p = l.next('auth_challenge');
  l.send({ type: 'auth_challenge_request' });
  return (await p)?.nonce ?? null;
}
async function authV2(l, ident, nonce, frameKey, { signedFrameKey = frameKey } = {}) {
  const ts = Date.now().toString();
  const signature = await sign(ident, `aregoland/ws-auth/v2|${ident.id}|${ts}|${nonce}|${signedFrameKey}`);
  const p = l.next('auth_ok');
  l.send({ type: 'auth', deviceId: ident.id, publicKeyJwk: ident.jwk, signature, timestamp: ts, auth_v: 2, frame_key: frameKey, hideOnlineStatus: true });
  return { ok: await p, proof: { signature, timestamp: ts } };
}
async function authLine(l, ident) {
  const p = l.next('auth_ok');
  l.send({ type: 'auth', deviceId: ident.id, publicKeyJwk: ident.jwk, hideOnlineStatus: true, ...(await signWsAuth(ident, l.ws)) });
  return p;
}
async function provenLine(ident) {
  const l = await line();
  const okFrame = await authLine(l, ident);
  if (okFrame?.proven !== true) throw new Error(`line for ${ident.id} not proven`);
  return l;
}
async function join(l, room) {
  const p = l.next('joined');
  l.send({ type: 'join', roomId: room });
  return p;
}

// ── WebAuthn assertion builder (mirror of signWithWebAuthn in crypto.ts) ─────
function rawToDer(raw) {
  const enc = (b) => {
    let i = 0; while (i < b.length - 1 && b[i] === 0) i++;
    let v = b.subarray(i);
    if (v[0] & 0x80) v = Buffer.concat([Buffer.from([0]), v]);
    return Buffer.concat([Buffer.from([0x02, v.length]), v]);
  };
  const r = enc(Buffer.from(raw.subarray(0, 32)));
  const s = enc(Buffer.from(raw.subarray(32, 64)));
  return Buffer.concat([Buffer.from([0x30, r.length + s.length]), r, s]);
}
async function webAuthnSign(ident, data, { origin = 'https://app.aregoland.eu', rpId = new URL(origin).hostname, flags = 0x05, crossOrigin } = {}) {
  const challengeBytes = Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(data)));
  const cd = { type: 'webauthn.get', challenge: b64url(challengeBytes), origin };
  if (crossOrigin !== undefined) cd.crossOrigin = crossOrigin;
  const clientDataJSON = Buffer.from(JSON.stringify(cd));
  const rpIdHash = Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  const authData = Buffer.concat([rpIdHash, Buffer.from([flags]), Buffer.from([0, 0, 0, 1])]);
  const cdHash = Buffer.from(await subtle.digest('SHA-256', clientDataJSON));
  const raw = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, Buffer.concat([authData, cdHash])));
  const payload = { s: b64url(rawToDer(raw)), a: b64url(authData), c: b64url(clientDataJSON) };
  return 'WA1:' + b64url(Buffer.from(JSON.stringify(payload)));
}
async function whoamiPost(ident, signature, ts) {
  return post(`/whoami/${encodeURIComponent(ident.id)}`, { sig: signature, ts, pubkey: ident.jwk });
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

let crashed = false;
try {
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  const deadline = Date.now() + 10000;
  let ready = false;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server exited at start (code=${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await settle(100);
  }
  if (!ready) throw new Error('server not ready');

  const anna = await makeIdentity();
  const victim = await makeIdentity();
  const intruder = await makeIdentity();
  const third = await makeIdentity();
  await check('1a a non-owner joins inbox:<victim>, sends into it, and receives nothing relayed there', async () => {
    const v = await provenLine(victim);
    assertEq(!!(await join(v, `inbox:${victim.id}`)), true, 'victim joined');
    const i = await provenLine(intruder);
    assertEq(!!(await join(i, `inbox:${victim.id}`)), true, 'intruder joined (to send)');
    const t = await provenLine(third);
    await join(t, `inbox:${victim.id}`);
    await settle(200);
    t.send({ type: 'smoke_note', room: `inbox:${victim.id}`, n: 1 });
    i.send({ type: 'smoke_note', room: `inbox:${victim.id}`, n: 2 });
    await settle(500);
    const atVictim = v.of('smoke_note').map((f) => f.n).sort().join(',');
    assertEq(atVictim, '1,2', 'victim gets both frames (relay keeps working for anyone)');
    assertEq(i.of('smoke_note').length, 0, 'intruder gets nothing');
  });

  // ── 2) update_presence metering ───────────────────────────────────────────
  await check('2 presence: 5 full lists at once, then deferred; only the newest deferred is answered', async () => {
    const watcher = await makeIdentity();
    const l = await provenLine(watcher);
    const ids = Array.from({ length: 200 }, (_, k) => `AC-0000-0000-${String(k).padStart(4, '0')}`);
    const before = l.of('presence_update').length;
    for (let k = 0; k < 8; k++) l.send({ type: 'update_presence', hideOnlineStatus: true, watchIds: ids });
    await settle(1500);
    assertEq(l.of('presence_update').length - before, 5, 'answered at once');
    await settle(10_000);
    assertEq(l.of('presence_update').length - before, 6, 'after one refill: exactly one more');
  });

  // ── 3) relay wake-ups ─────────────────────────────────────────────────────
  await check('3a anonymous sender: no wake-up', async () => {
    const target = await makeIdentity();
    assertEq((await registerPush(target)).status, 200, 'push registered');
    const l = await line();
    l.send({ type: 'auth', deviceId: (await makeIdentity()).id, hideOnlineStatus: true });
    await l.next('auth_ok');
    await join(l, `inbox:${target.id}`);
    l.send({ type: 'smoke_note', room: `inbox:${target.id}` });
    await settle(800);
    assertEq(to(target.id).length, 0, 'pushes');
  });
  await check('3b proven sender: at most 5 relay wake-ups a minute (one per target)', async () => {
    const sender = await makeIdentity();
    const l = await provenLine(sender);
    const targets = [];
    for (let k = 0; k < 7; k++) {
      const t = await makeIdentity();
      assertEq((await registerPush(t)).status, 200, 'push registered');
      targets.push(t);
      await join(l, `inbox:${t.id}`);
    }
    for (const t of targets) l.send({ type: 'smoke_note', room: `inbox:${t.id}` });
    await waitFor(() => targets.filter((t) => to(t.id).length > 0).length >= 5, 3000);
    await settle(500);
    assertEq(targets.filter((t) => to(t.id).length > 0).length, 5, 'targets woken');
  });
  await check('3c the target\'s audible pot counts: after 3 tones from /push/wakeup the relay wake-up is quiet', async () => {
    const target = await makeIdentity();
    assertEq((await registerPush(target)).status, 200, 'push registered');
    for (let k = 0; k < 3; k++) {
      const s = await makeIdentity();
      const timestamp = new Date().toISOString();
      const signature = await sign(s, `aregoland/push-wakeup/v2|${s.id}|${target.id}|${timestamp}|message|0|0`);
      assertEq((await post('/push/wakeup', { device_id: s.id, target_device_id: target.id, signature, timestamp, kind: 'message', sig_v: 2, public_key_jwk: s.jwk })).status, 200, 'wakeup');
    }
    assertEq(await waitFor(() => to(target.id).length === 3), true, 'three wake-ups arrived');
    assertEq(to(target.id).filter((a) => a.payload.quiet === true).length, 0, 'all three audible');
    const sender = await makeIdentity();
    const l = await provenLine(sender);
    await join(l, `inbox:${target.id}`);
    l.send({ type: 'smoke_note', room: `inbox:${target.id}` });
    assertEq(await waitFor(() => to(target.id).length === 4), true, 'relay wake-up arrived');
    assertEq(to(target.id)[3].payload.quiet, true, 'relay wake-up is quiet');
  });

} catch (err) {
  crashed = true;
  console.error('CRASH', err?.stack || err);
} finally {
  for (const ws of sockets) { try { (ws.ws ?? ws).close(); } catch {} }
  child.kill('SIGTERM');
  mock.close();
  mock.closeAllConnections?.();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
if (crashed || failed) {
  console.error(childOutput.join('').split('\n').slice(-40).join('\n'));
  console.error(`\n${ok} ok, ${failed} failed${crashed ? ', crashed' : ''}`);
  process.exit(1);
}
console.log(`\n${ok} ok, 0 failed`);
process.exit(0);
