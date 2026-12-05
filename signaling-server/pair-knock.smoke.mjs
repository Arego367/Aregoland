// Smoke for 2826m — the knock on a pair room the target has not opened.
//
// A removed contact (or a stranger) who writes sits in `<a>:<b>` alone: the
// target's app opens pair rooms only for contacts and kept chats, so nothing
// arrived and nothing was acknowledged — P84 on card 4 stayed „in Zustellung".
// The sender's signed wake now also knocks (`knockPairRoom`):
//
//   K1 sender seated, target online but not in the room → the target's line
//      gets `pair_knock` with `peer` = sender, attested under its frame key.
//   K2 the sender gets the same answer as before (`{ ok: true }`).
//   K3 a second wake within the window knocks no second time.
//   K4 a sender who is NOT in the room knocks nobody (no room opened on a bare id).
//   K5 a target already seated in the room is not knocked.
//   K6 a sender the target banned knocks nobody (1197: as unheard as his wake).
//   K7 a self-test wake knocks nobody.
//   K8 (5932) a wake that came a moment BEFORE its sender's seat in the room
//      knocks when the seat is taken — the fresh house member's first report
//      raced its own room join, and the founder never opened the room.
//   K9 a seat taken after PAIR_KNOCK_MISSED_MS, or by somebody else, knocks nobody.
//
// Run: node signaling-server/pair-knock.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { createHmac, randomBytes, webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signWsAuth, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('pair-knock-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let ok = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) { ok++; console.log(`  ok   ${name}`); } else { fail++; console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function verifies(raw, keyHex) {
  const m = /,"srv":"([0-9a-f]{64})"\}$/.exec(raw);
  if (!m || !keyHex) return false;
  const body = `${raw.slice(0, m.index)}}`;
  const mac = createHmac('sha256', Buffer.from(keyHex, 'hex')).update(`aregoland-server-frame:v1\n${body}`).digest('hex');
  return mac === m[1];
}

/** An app line: proven `auth` with a frame key, `inbox:<me>` joined. */
class Line {
  constructor(ident) { this.ident = ident; this.key = randomBytes(32).toString('hex'); this.frames = []; }
  async open() {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (m) => this.frames.push(m.toString()));
    const proof = await signWsAuth(this.ident, this.ws, { frameKey: this.key });
    this.ws.send(JSON.stringify({ type: 'auth', deviceId: this.ident.id, publicKeyJwk: this.ident.jwk, ...proof, frame_key: this.key }));
    this.ws.send(JSON.stringify({ type: 'join', roomId: `inbox:${this.ident.id}` }));
    await sleep(300);
    return this;
  }
  /** Join a pair room with the line-bound proof, as the mux does. */
  async joinPair(roomId) {
    this.ws.send(JSON.stringify({ type: 'join', roomId, mux: true, ...(await lineProof(this.ws, this.ident, 'join')) }));
    for (let i = 0; i < 60; i++) {
      if (this.frames.some((f) => { try { const m = JSON.parse(f); return m.type === 'joined' && m.room === roomId; } catch { return false; } })) return true;
      await sleep(25);
    }
    return false;
  }
  mark() { return this.frames.length; }
  since(mark, type) {
    return this.frames.slice(mark).filter((f) => { try { return JSON.parse(f).type === type; } catch { return false; } });
  }
  close() { try { this.ws.close(); } catch {} }
}

const pairRoom = (a, b) => [a, b].sort().join(':');

async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
}
async function sign(ident, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
/** As `sendWakeup` signs it (v2). */
async function wakeup(sender, targetId, kind = 'message', extra = {}) {
  const timestamp = new Date().toISOString();
  const test = extra.test === true ? '1' : '0';
  const signature = await sign(sender, `aregoland/push-wakeup/v2|${sender.id}|${targetId}|${timestamp}|${kind}|${test}|0`);
  return post('/push/wakeup', { device_id: sender.id, target_device_id: targetId, signature, timestamp, kind, sig_v: 2, public_key_jwk: sender.jwk, ...extra });
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));

const lines = [];
try {
  const deadline = Date.now() + 10_000;
  for (;;) {
    try { if ((await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
    if (Date.now() > deadline) throw new Error('server not ready');
    await sleep(100);
  }

  // ── K1–K3: the removed contact writes ─────────────────────────────────
  {
    const A = await makeIdentity();
    const B = await makeIdentity();
    const LA = await new Line(A).open(); lines.push(LA);
    const LB = await new Line(B).open(); lines.push(LB);
    const room = pairRoom(A.id, B.id);
    check('K0 B sits in the pair room', await LB.joinPair(room));
    const m = LA.mark();
    const r = await wakeup(B, A.id);
    await sleep(300);
    const got = LA.since(m, 'pair_knock');
    check('K1 A is knocked with peer = B', got.length === 1 && JSON.parse(got[0]).peer === B.id, `got ${got.length}`);
    check('K1b … in the server\'s attested voice', got.length === 1 && verifies(got[0], LA.key));
    check('K2 the sender\'s answer is unchanged', r.status === 200 && r.text === '{"ok":true}', `${r.status} ${r.text}`);
    const m2 = LA.mark();
    // The sender's own pot allows 5/min; the second wake comes through it.
    await wakeup(B, A.id);
    await sleep(300);
    check('K3 a second wake within the window knocks no second time', LA.since(m2, 'pair_knock').length === 0);
  }

  // ── K4: sender not in the room ────────────────────────────────────────
  {
    const A = await makeIdentity();
    const B = await makeIdentity();
    const LA = await new Line(A).open(); lines.push(LA);
    const m = LA.mark();
    await wakeup(B, A.id);
    await sleep(300);
    check('K4 a sender outside the room knocks nobody', LA.since(m, 'pair_knock').length === 0);
  }

  // ── K5: target already seated ─────────────────────────────────────────
  {
    const A = await makeIdentity();
    const B = await makeIdentity();
    const LA = await new Line(A).open(); lines.push(LA);
    const LB = await new Line(B).open(); lines.push(LB);
    const room = pairRoom(A.id, B.id);
    await LB.joinPair(room);
    check('K5a A sits in the room as well', await LA.joinPair(room));
    const m = LA.mark();
    await wakeup(B, A.id);
    await sleep(300);
    check('K5 a target already in the room is not knocked', LA.since(m, 'pair_knock').length === 0);
  }

  // ── K6: banned sender ─────────────────────────────────────────────────
  {
    const A = await makeIdentity();
    const B = await makeIdentity();
    const LA = await new Line(A).open(); lines.push(LA);
    const LB = await new Line(B).open(); lines.push(LB);
    const timestamp = Date.now();
    const signature = await sign(A, `contact-ban-set|${A.id}|${B.id}|${timestamp}`);
    const ban = await post('/contact-ban', { target_id: B.id, timestamp, signature, blocker_public_key_jwk: A.jwk }, { 'x-aregoland-id': A.id });
    check('K6a A bans B', ban.status === 200, `status ${ban.status}`);
    await LB.joinPair(pairRoom(A.id, B.id));
    const m = LA.mark();
    const r = await wakeup(B, A.id);
    await sleep(300);
    check('K6 a banned sender knocks nobody', LA.since(m, 'pair_knock').length === 0);
    check('K6b … and gets the same answer', r.status === 200 && r.text === '{"ok":true}');
  }

  // ── K7: self test ─────────────────────────────────────────────────────
  {
    const A = await makeIdentity();
    const LA = await new Line(A).open(); lines.push(LA);
    const m = LA.mark();
    await wakeup(A, A.id, 'message', { test: true });
    await sleep(300);
    check('K7 a self-test wake knocks nobody', LA.since(m, 'pair_knock').length === 0);
  }

  // ── K8: the wake came before the seat (5932) ──────────────────────────
  {
    const A = await makeIdentity();
    const B = await makeIdentity();
    const LA = await new Line(A).open(); lines.push(LA);
    const LB = await new Line(B).open(); lines.push(LB);
    const room = pairRoom(A.id, B.id);
    const m = LA.mark();
    await wakeup(B, A.id);
    await sleep(200);
    check('K8a no knock while B is not seated', LA.since(m, 'pair_knock').length === 0);
    check('K8b B takes its seat', await LB.joinPair(room));
    await sleep(300);
    const got = LA.since(m, 'pair_knock');
    check('K8 the seat knocks A with peer = B', got.length === 1 && JSON.parse(got[0]).peer === B.id && verifies(got[0], LA.key), `got ${got.length}`);
  }

  // ── K9: the target's seat does not knock for the sender ───────────────
  {
    const A = await makeIdentity();
    const B = await makeIdentity();
    const LA = await new Line(A).open(); lines.push(LA);
    const LB = await new Line(B).open(); lines.push(LB);
    const room = pairRoom(A.id, B.id);
    const mb = LB.mark();
    await wakeup(B, A.id);
    await sleep(200);
    check('K9a A takes its seat', await LA.joinPair(room));
    await sleep(300);
    check('K9 a seat of the other side knocks nobody', LB.since(mb, 'pair_knock').length === 0 && LA.since(0, 'pair_knock').length === 0);
  }
} catch (err) {
  fail++;
  console.error(err?.stack || err);
  console.error(out.slice(-20).join(''));
} finally {
  for (const l of lines) l.close();
  child.kill('SIGTERM');
  await sleep(200);
}

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
