// 4220 Stage 1 part 1 — the Nest's own outward line (`daemon/nest/nest-line.js`).
//
// Held here:
//   [core] the `auth` frame carries the app's line-bound proof (auth_v 3): the
//          identity key signs the session key, the session key signs THIS
//          line's nonce for `auth` — checked exactly as the server's
//          `verifyLineSessionProof` does (same strings, same keys)
//   [core] the proof does not hold on another line (other nonce) or for
//          another purpose (a `join` binding)
//   [core] the line logs in after `auth_challenge`, counts as online only on a
//          PROVEN `auth_ok`, keeps „zuletzt gesehen" in the account store,
//          answers silence with a new line, backs off after a drop and waits
//          long after a refused proof
//
// Runs as:  node tests/nest-line.smoke.mjs

import { EventEmitter } from 'node:events';
import { buildNestAuthFrame, startNestLine, nextReconnectDelay, RECONNECT_BASE_MS, RECONNECT_MAX_MS } from '../daemon/nest/nest-line.js';
import { loadOrCreateIdentity } from '../daemon/identity.js';
import { deriveDeviceIdFromJwk } from '../daemon/nest/account-crypto.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const { subtle } = globalThis.crypto;

const dir = mkdtempSync(join(tmpdir(), 'nest-line-'));
const identity = await loadOrCreateIdentity(dir);
const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);

async function verifyEcdsa(jwk, sigB64, data) {
  const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sigB64, 'base64'), new TextEncoder().encode(data));
}
/** The server's check (server.js verifyLineSessionProof), restated. */
async function serverAccepts(frame, nonce, purpose) {
  if (frame.auth_v !== 3 || frame.deviceId !== deviceId) return false;
  if (await deriveDeviceIdFromJwk(frame.publicKeyJwk) !== deviceId) return false;
  const sj = frame.session_jwk;
  if (!await verifyEcdsa(frame.publicKeyJwk, frame.signature, `aregoland/ws-session/v1|${deviceId}|${sj.x}|${sj.y}|${frame.timestamp}`)) return false;
  return verifyEcdsa(sj, frame.binding, `aregoland/ws-bind/v1|${deviceId}|${nonce}|${purpose}|`);
}

// ── the proof ───────────────────────────────────────────────────────────────
{
  const frame = await buildNestAuthFrame({ deviceId, publicKeyJwk: identity.publicKeyJwk, privateKeyJwk: identity.privateKeyJwk, nonce: 'n-1' });
  ok(frame.type === 'auth' && frame.hideOnlineStatus === true, '[core] an `auth` frame, not shown as a person online');
  ok(await serverAccepts(frame, 'n-1', 'auth'), '[core] the server\'s proof check accepts it for this line');
  ok(!(await serverAccepts(frame, 'n-2', 'auth')), '[core] …and not on another line (other nonce)');
  ok(!(await serverAccepts(frame, 'n-1', 'join')), '[core] …and not for another purpose');
  let threw = false;
  try { await buildNestAuthFrame({ deviceId, publicKeyJwk: identity.publicKeyJwk, privateKeyJwk: identity.privateKeyJwk, nonce: '' }); } catch { threw = true; }
  ok(threw, '[core] no nonce, no frame');
}

// ── the backoff ─────────────────────────────────────────────────────────────
ok(nextReconnectDelay(0) === RECONNECT_BASE_MS && nextReconnectDelay(1) === 2 * RECONNECT_BASE_MS, '[core] the wait doubles after each drop');
ok(nextReconnectDelay(40) === RECONNECT_MAX_MS, '[core] …capped');

// ── the line against a stand-in server ──────────────────────────────────────
const sockets = [];
class FakeWs extends EventEmitter {
  constructor(url) { super(); this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); setTimeout(() => { this.readyState = 1; this.emit('open'); }, 1); }
  send(text) {
    const msg = JSON.parse(text);
    this.sent.push(msg);
    if (msg.type === 'auth_challenge_request') setTimeout(() => this.emit('message', JSON.stringify({ type: 'auth_challenge', nonce: `nonce-${sockets.indexOf(this)}` })), 1);
    if (msg.type === 'auth') setTimeout(async () => {
      const proven = this.refuse ? false : await serverAccepts(msg, `nonce-${sockets.indexOf(this)}`, 'auth');
      this.emit('message', JSON.stringify({ type: 'auth_ok', proven }));
    }, 1);
    if (msg.type === 'ping' && !this.silent) setTimeout(() => this.emit('message', JSON.stringify({ type: 'pong' })), 1);
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.emit('close'), 1); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const kv = new Map();
const store = { get: (k) => kv.get(k) ?? null, set: (k, v) => kv.set(k, v) };
const got = [];
const line = startNestLine({
  wsUrl: 'wss://test', deviceId, identity, store, onMessage: (m) => got.push(m),
  WebSocketImpl: FakeWs, heartbeatMs: 30, pongTimeoutMs: 20, baseDelayMs: 10, authErrorDelayMs: 400,
});
await wait(80);
ok(line.isOnline(), '[core] online after a proven `auth_ok`');
ok(Number(kv.get('line_last_ok')) > 0 && line.lastOkAt() > 0, '[core] „zuletzt gesehen" kept in the account store');
sockets[0].emit('message', JSON.stringify({ type: 'something', x: 1 }));
await wait(5);
ok(got.some((m) => m.type === 'something'), '[core] frames after the login reach the handler');

// silence → a new line
sockets[0].silent = true;
await wait(150);
ok(sockets.length >= 2 && sockets[0].readyState === 3, '[core] silence on the line → it is closed and a new one opened');
await wait(80);
ok(line.isOnline(), '[core] …and the new line is online again');

// a refused proof → not online, long wait
const before = sockets.length;
const last = sockets[sockets.length - 1];
FakeWs.prototype.refuse = true;
last.close();
await wait(120);
ok(!line.isOnline(), '[core] an unproven `auth_ok` does not count as online');
const afterRefused = sockets.length;
await wait(150);
ok(sockets.length === afterRefused && afterRefused > before, '[core] after a refused proof it waits long, no hammering');
line.close();
FakeWs.prototype.refuse = false;

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
