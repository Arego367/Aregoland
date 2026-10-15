// 3301 (H4a) — the server carries 1:1 for a further identity of a line.
//
//   1. A contact request to a profile reaches the line that carries the
//      profile (auth_identity), tagged `for_identity` — never as the line's own.
//   2. One shared mux line sits in pair rooms as the line's own identity AND as
//      a profile, each proven with its own key (purpose 'join'); the profile's
//      proof opens no other id's room, and the line's own id is not replaced.
//      The other side is told it is there (presence per room seat).
//   3. A frame relayed into the profile's pair room reaches the other side.
//
// Run: node signaling-server/identity-pair-room.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import {
  makeIdentity, signEudiRegister, signIdentitySeparate, signFskSelfSet, signWsAuth, lineProof,
  signIdentityLink, signIdentityList, signAlIdChange,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('identity-pair-room-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ok: ${msg}`); else { failed++; console.error(`  FAIL: ${msg}`); } };
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const sockets = [];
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
      if (f) { clearInterval(t); clearTimeout(to); resolve(f); }
    }, 10);
    const to = setTimeout(() => { clearInterval(t); resolve(null); }, ms);
  });
  return { ws, frames, next, send: (m) => ws.send(JSON.stringify(m)), of: (type) => frames.filter((f) => f.type === type) };
}
async function provenLine(ident) {
  const l = await line();
  const p = l.next('auth_ok');
  l.send({ type: 'auth', deviceId: ident.id, publicKeyJwk: ident.jwk, hideOnlineStatus: true, ...(await signWsAuth(ident, l.ws)) });
  const okFrame = await p;
  if (okFrame?.proven !== true) throw new Error(`line for ${ident.id} not proven`);
  return l;
}
async function proveIdentity(l, ident, { signer = ident } = {}) {
  const proof = await lineProof(l.ws, signer, 'auth-identity');
  const answer = Promise.race([l.next('auth_identity_ok'), l.next('auth_identity_error')]);
  l.send({ type: 'auth_identity', ...proof, deviceId: ident.id, publicKeyJwk: ident.jwk });
  return answer;
}
async function profileProof(voucher, newId, hash, root, timestamp) {
  const data = voucher.id + 'identity_link_profile' + newId + hash + root + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, voucher.priv, new TextEncoder().encode(data));
  return { device_id: voucher.id, public_key_jwk: voucher.jwk, signature: Buffer.from(sig).toString('base64') };
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const out = [];
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));


async function signedContactRequest(sender, targetId) {
  const ts = Date.now();
  const canonical = `contact-request|${sender.id}|${targetId}|${ts}`;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, sender.priv, new TextEncoder().encode(canonical));
  const payload = Buffer.from(JSON.stringify({ v: 1, deviceId: sender.id, displayName: '', publicKeyJwk: sender.jwk, exp: Date.now() + 86_400_000, n: 'n' })).toString('base64');
  return { payload, signature: Buffer.from(sig).toString('base64'), timestamp: ts };
}
async function acceptStrangers(ident) {
  const ts = Date.now();
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(`contact-request-policy|${ident.id}|1|${ts}`));
  return post('/contact-request-policy', { deviceId: ident.id, accept: true, timestamp: ts, publicKeyJwk: ident.jwk, signature: Buffer.from(sig).toString('base64') });
}
async function join(l, roomId, ident) {
  const proof = ident ? await lineProof(l.ws, ident, 'join') : {};
  const seen = l.frames.length;
  const answer = new Promise((resolve) => { const t = setInterval(() => { const f = l.frames.slice(seen).find((x) => (x.type === 'joined' || x.type === 'join_rejected') && (x.room === roomId)); if (f) { clearInterval(t); resolve(f); } }, 10); setTimeout(() => { clearInterval(t); resolve(null); }, 3000); });
  l.send({ type: 'join', roomId, selfId: ident?.id, mux: true, ...proof, ...(ident ? { deviceId: ident.id, publicKeyJwk: ident.jwk } : {}) });
  return answer;
}

try {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await settle(100);
  }
  const HASH = 'eudi-hash-3301-h4a';
  const K = await makeIdentity();
  const P = await makeIdentity();
  const X = await makeIdentity();
  ok((await post('/eudi/register', await signEudiRegister(K, HASH))).status === 200, 'setup: K registers');
  ok((await post('/fsk/self-set', await signFskSelfSet(K, 18))).status === 200, 'setup: K at 18');
  ok((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', P))).status === 200, 'setup: profile P');
  ok((await post('/eudi/register', await signEudiRegister(X, 'eudi-hash-3301-h4a-x'))).status === 200, 'setup: another person X');
  ok((await post('/fsk/self-set', await signFskSelfSet(X, 18))).status === 200, 'setup: X at 18');
  ok((await acceptStrangers(P)).status === 200 && (await acceptStrangers(K)).status === 200, 'setup: K and P take requests from strangers');

  console.log('--- 1: a contact request to the profile reaches the line that carries it ---');
  const k = await provenLine(K);
  const a = await proveIdentity(k, P);
  ok(a?.type === 'auth_identity_ok', 'setup: P proven on K\'s line');
  const xLine = await provenLine(X);
  const got = k.next('contact_request');
  const r1 = await post(`/contact-request/${encodeURIComponent(P.id)}`, await signedContactRequest(X, P.id));
  ok(r1.status === 202, `1 the request is taken (${r1.status} ${JSON.stringify(r1.json)})`);
  const f1 = await got;
  ok(f1?.for_identity === P.id, '1 it reaches K\'s line tagged for P — never as K\'s own');
  const gotK = k.next('contact_request');
  await post(`/contact-request/${encodeURIComponent(K.id)}`, await signedContactRequest(X, K.id));
  const f2 = await gotK;
  ok(!!f2 && f2.for_identity === undefined, '1 a request to K stays untagged');

  console.log('--- 2: one shared mux line sits in pair rooms as K and as P ---');
  const mux = await line();
  const roomP = [P.id, X.id].sort().join(':');
  const roomK = [K.id, X.id].sort().join(':');
  const j0 = await join(mux, roomP, null);
  ok(j0?.type === 'join_rejected' && j0.reason === 'proof_required', '2 no proof → refused');
  const jK = await join(mux, roomK, K);
  ok(jK?.type === 'joined', '2 the line joins K\'s pair room as K');
  const jP = await join(mux, roomP, P);
  ok(jP?.type === 'joined', '2 the same line joins P\'s pair room as P');
  const jWrong = await join(mux, [K.id, 'AC-0000-0000-0000-0000-0000-0001'].sort().join(':'), P);
  ok(jWrong?.type === 'join_rejected' && jWrong.reason === 'not_a_member', '2 P\'s proof opens no room of another id');
  const xMux = await line();
  const peerSeen = new Promise((resolve) => { const t = setInterval(() => { const f = mux.frames.find((x) => x.type === 'peer_joined' && x.room === roomP); if (f) { clearInterval(t); resolve(f); } }, 10); setTimeout(() => { clearInterval(t); resolve(null); }, 3000); });
  const jX = await join(xMux, roomP, X);
  ok(jX?.type === 'joined' && jX.gegenseite === true, '2 X joining P\'s room sees the other side there');
  const pj = await peerSeen;
  ok(pj?.gegenseite === true, '2 and the line sitting there as P is told the other side came');
  // The line's own id stays K after P's join: an account room (device sync,
  // only devices of the SAME account) still takes the line without a new claim.
  const jAcc = await join(mux, 'dsrtc:smoke-3301-h4a', null);
  ok(jAcc?.type === 'joined', '2 after P joined, the line is still K\'s own (an account room of K takes it)');

  console.log('--- 3: a relay in P\'s room crosses to X ---');
  const relayed = new Promise((resolve) => { const t = setInterval(() => { const f = xMux.frames.find((x) => x.type === 'smoke_relay'); if (f) { clearInterval(t); resolve(f); } }, 10); setTimeout(() => { clearInterval(t); resolve(null); }, 3000); });
  mux.send({ type: 'smoke_relay', room: roomP, n: 1 });
  ok(!!(await relayed), '3 a frame sent into P\'s room reaches X');
  for (const s of [k, xLine]) { try { s.ws.close(); } catch {} }
} catch (e) {
  failed++;
  console.error(e?.stack || e);
  console.error(out.slice(-30).join(''));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGKILL');
}
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
process.exit(0);
