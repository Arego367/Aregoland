// Smoke-Test 2955 — the WS ownership proof is bound to its line.
//
// Before 2955 the `auth` proof was a signature over `<id>auth<ts>`: a captured
// frame verified on any line for five minutes, with any `frame_key`. Now a
// line asks for a nonce (`auth_challenge_request` → `auth_challenge`) and
// sends the session proof (`auth_v: 3`): the identity signs a session key once
// (`aregoland/ws-session/v1|id|x|y|ts`), per line the session key signs
// `aregoland/ws-bind/v1|id|nonce|purpose|frame_key` (one touch for all lines;
// server.js `verifyLineSessionProof`, client `getLineProof` in
// ownership-proof.ts). Since 2955bs nothing else proves; the old
// `<id>auth<ts>` came back for the live app (2998) and went again with 2955iq,
// once every live build sent auth_v 3. Checked:
//   1. The interim v2 (identity signs the nonce directly) → not proven.
//   3. A v3 frame on a line that never asked for a nonce → not proven.
//   5. A fresh request replaces the nonce: a v3 proof for the older nonce →
//      not proven.
//   6. The challenge is asked, not pushed: a line that never asks gets no
//      frame from the server before its own first frame.
//   7. The old `<id>auth<ts>`, fresh and by the right key → not proven
//      (2955iq).
//   8. v3 `auth` on its own line → proven; the same frame on another line →
//      not proven; frame_key swapped → not proven.
//   9. One session signature serves two lines (each binds its own nonce).
//  10. A binding by another session key than the one named → not proven.
//  11. The Nest's inbox join (daemon buildInboxListenJoin with the line's
//      nonce) sits in its room; replayed on another line → inbox_listen_refused.
//  12. An `auth` binding sent as a `join` → refused (the purpose is signed).
//  13. The old `<id>auth<ts>` in a proving `join`, fresh → refused (2955iq).
//  14. 4117: a session signature three days old (kept across a locked phone,
//      `ownership-proof.ts`) still proves, at `auth` and at a pair-room join;
//      eight days old, or ten minutes ahead → not proven / proof_required.
//
// Lauf: node signaling-server/ws-auth-binding.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { makeIdentity } from './test-child-identity.mjs';
import { buildInboxListenJoin, askLineNonce } from '../daemon/nest/account-pairing.js';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk as deriveNestDeviceId } from '../daemon/nest/account-crypto.js';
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

/** A session proof as the app makes it (`getSessionProof` in ownership-proof.ts). */
async function sessionOf(ident, at = Date.now()) {
  const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const full = await subtle.exportKey('jwk', pair.publicKey);
  const jwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const timestamp = String(at);
  const signature = await sign(ident, `aregoland/ws-session/v1|${ident.id}|${jwk.x}|${jwk.y}|${timestamp}`);
  return { ident, key: pair.privateKey, jwk, timestamp, signature };
}
async function v3Fields(session, nonce, purpose, fk = '') {
  const raw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, session.key,
    new TextEncoder().encode(`aregoland/ws-bind/v1|${session.ident.id}|${nonce}|${purpose}|${fk}`));
  return {
    deviceId: session.ident.id, publicKeyJwk: session.ident.jwk, signature: session.signature,
    timestamp: session.timestamp, auth_v: 3, session_jwk: session.jwk, binding: Buffer.from(raw).toString('base64'),
  };
}

let failed = false;
let nestDir = null;
try {
  await waitForReady();
  console.log('server ready');

  const me = await makeIdentity();
  const fk = frameKey();
  const sess = await sessionOf(me);

  // 1) The interim v2 proves nothing any more.
  {
    const a = await openLine();
    assertEq(await proven(a, await v2Auth(me, await askNonce(a), fk)), false, '1 2955bs: v2 refused');
  }

  // 3) A v3 frame on a line that never asked.
  {
    const donor = await openLine();
    const f = { type: 'auth', ...(await v3Fields(sess, await askNonce(donor), 'auth')) };
    const c = await openLine();
    assertEq(await proven(c, f), false, '3 v3 frame on a line without nonce → not proven');
  }

  // 5) A fresh request replaces the nonce: the older one no longer proves.
  {
    const e = await openLine();
    const old = await askNonce(e);
    await askNonce(e);
    assertEq(await proven(e, { type: 'auth', ...(await v3Fields(sess, old, 'auth')) }), false, '5 superseded nonce → not proven');
  }

  // 6) Asked, not pushed: nothing arrives on a quiet line.
  {
    const q = await openLine();
    const unsolicited = await nextFrame(q, null, 800);
    assertEq(unsolicited, null, '6 no frame before the line speaks');
  }

  // 7) The old proof — refused since 2955iq, even fresh and by the right key.
  {
    const l = await openLine();
    const timestamp = Date.now().toString();
    const signature = await sign(me, me.id + 'auth' + timestamp);
    assertEq(await proven(l, { type: 'auth', deviceId: me.id, publicKeyJwk: me.jwk, signature, timestamp }), false,
      '7 2955iq: legacy <id>auth<ts> → not proven');
  }

  // 8) v3 auth.
  {
    const l1 = await openLine();
    const f1 = { type: 'auth', ...(await v3Fields(sess, await askNonce(l1), 'auth', fk)), frame_key: fk };
    assertEq(await proven(l1, f1), true, '8a v3 auth on its own line → proven');
    const l2 = await openLine();
    await askNonce(l2);
    assertEq(await proven(l2, f1), false, '8b v3 frame on another line → not proven');
    const l3 = await openLine();
    const f3 = { type: 'auth', ...(await v3Fields(sess, await askNonce(l3), 'auth', fk)), frame_key: frameKey() };
    assertEq(await proven(l3, f3), false, '8c v3 frame_key swapped → not proven');
  }

  // 9) One session signature, two lines.
  {
    const l4 = await openLine();
    const l5 = await openLine();
    const [n4, n5] = [await askNonce(l4), await askNonce(l5)];
    assertEq(await proven(l4, { type: 'auth', ...(await v3Fields(sess, n4, 'auth')) }), true, '9a first line with the session');
    assertEq(await proven(l5, { type: 'auth', ...(await v3Fields(sess, n5, 'auth')) }), true, '9b second line with the same session');
  }

  // 10) Binding by a session key other than the one named.
  {
    const other = await sessionOf(me);
    const l6 = await openLine();
    const nonce = await askNonce(l6);
    const f = { type: 'auth', ...(await v3Fields(sess, nonce, 'auth')) };
    const forged = { ...f, binding: (await v3Fields(other, nonce, 'auth')).binding };
    assertEq(await proven(l6, forged), false, '10 binding by another session key → not proven');
  }

  // 11) The Nest's inbox join, bound to its line.
  nestDir = mkdtempSync(join(tmpdir(), 'nest-2955bq-'));
  const nest = await loadOrCreateIdentity(nestDir);
  const nestId = await deriveNestDeviceId(nest.publicKeyJwk);
  const refusedOrJoined = (ws, room) => new Promise((res) => {
    const t = setTimeout(() => { ws.off('message', on); res('silent'); }, 3000);
    const on = (m) => {
      let msg; try { msg = JSON.parse(m.toString()); } catch { return; }
      if (msg.type === 'inbox_listen_refused' && msg.room === room) { clearTimeout(t); ws.off('message', on); res('refused'); }
      if (msg.type === 'joined' && msg.room === room) { clearTimeout(t); ws.off('message', on); res('joined'); }
    };
    ws.on('message', on);
  });
  let nestJoin;
  {
    const nl = await openLine();
    const nonce = await askLineNonce(nl);
    assertEq(typeof nonce, 'string', '11 the daemon gets its line nonce');
    nestJoin = await buildInboxListenJoin({ deviceId: nestId, publicKeyJwk: nest.publicKeyJwk, privateKeyJwk: nest.privateKeyJwk, nonce });
    assertEq(nestJoin.auth_v, 3, '11 the daemon join carries the session proof');
    const noRefusal = nextFrame(nl, 'inbox_listen_refused', 2500);
    nl.send(JSON.stringify(nestJoin));
    assertEq(await noRefusal, null, '11a bound Nest join: no refusal');
    const nl2 = await openLine();
    await askLineNonce(nl2);
    const answer2 = refusedOrJoined(nl2, nestJoin.roomId);
    nl2.send(JSON.stringify(nestJoin));
    // A refused proof may still answer `joined` first; wait for the refusal itself.
    const refusal = await nextFrame(nl2, 'inbox_listen_refused', 3000);
    await answer2;
    assertEq(refusal?.room, nestJoin.roomId, '11b same join on another line → inbox_listen_refused');
  }

  // 12) An auth binding does not pass as a join.
  {
    const jl = await openLine();
    const nonce = await askNonce(jl);
    const f = await v3Fields(sess, nonce, 'auth');
    const room = `inbox:${me.id}`;
    const refusal = nextFrame(jl, 'inbox_listen_refused', 3000);
    jl.send(JSON.stringify({ type: 'join', roomId: room, ...f }));
    assertEq((await refusal)?.room, room, '12 auth-purpose binding as join → refused');
  }

  // 13) The old proof in a proving join — refused since 2955iq.
  {
    const jl = await openLine();
    const timestamp = Date.now().toString();
    const signature = await sign(me, me.id + 'auth' + timestamp);
    const room = `inbox:${me.id}`;
    const refusal = nextFrame(jl, 'inbox_listen_refused', 3000);
    jl.send(JSON.stringify({ type: 'join', roomId: room, deviceId: me.id, publicKeyJwk: me.jwk, signature, timestamp }));
    assertEq((await refusal)?.room, room, '13 2955iq: fresh legacy join proof → refused');
  }

  // 14) 4117: the session signature may be days old — the binding is fresh.
  {
    const DAY = 24 * 60 * 60 * 1000;
    const kept = await sessionOf(me, Date.now() - 3 * DAY);
    const a = await openLine();
    assertEq(await proven(a, { type: 'auth', ...(await v3Fields(kept, await askNonce(a), 'auth')) }), true, '14a 4117: three-day-old session signature → proven');
    const other = await makeIdentity();
    const room = [me.id, other.id].sort().join(':');
    const pairJoin = async (session) => {
      const jl = await openLine();
      const f = await v3Fields(session, await askNonce(jl), 'join');
      const answer = new Promise((res) => {
        const t = setTimeout(() => { jl.off('message', on); res('silent'); }, 3000);
        const on = (m) => {
          let msg; try { msg = JSON.parse(m.toString()); } catch { return; }
          if (msg.room !== room) return;
          if (msg.type === 'joined') { clearTimeout(t); jl.off('message', on); res('joined'); }
          if (msg.type === 'join_rejected') { clearTimeout(t); jl.off('message', on); res(msg.reason); }
        };
        jl.on('message', on);
      });
      jl.send(JSON.stringify({ type: 'join', roomId: room, selfId: me.id, mux: true, ...f }));
      return answer;
    };
    assertEq(await pairJoin(kept), 'joined', '14b 4117: three-day-old session signature → pair room joined');
    const stale = await sessionOf(me, Date.now() - 8 * DAY);
    const b = await openLine();
    assertEq(await proven(b, { type: 'auth', ...(await v3Fields(stale, await askNonce(b), 'auth')) }), false, '14c eight days old → not proven');
    assertEq(await pairJoin(stale), 'proof_required', '14d eight days old → pair join refused');
    const ahead = await sessionOf(me, Date.now() + 10 * 60 * 1000);
    const c = await openLine();
    assertEq(await proven(c, { type: 'auth', ...(await v3Fields(ahead, await askNonce(c), 'auth')) }), false, '14e ten minutes ahead → not proven');
  }

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const l of childOutput.slice(-20)) console.error(l.trimEnd());
} finally {
  for (const ws of lines) { try { ws.close(); } catch {} }
  if (nestDir) { try { rmSync(nestDir, { recursive: true, force: true }); } catch {} }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
