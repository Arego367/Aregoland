// 3301 (F6) — one inbox line carries the person's further identities.
//
//   1. On a proven line, `auth_identity` with the line-bound proof of a profile
//      of the same person answers `auth_identity_ok` with that profile's own
//      session token, which then stands for the profile at HTTP routes.
//   2. Refused: before the line's own proof, a stranger's id, a proof for
//      another line, a proof by the wrong key.
//   3. The profile's inbox room is joined only on request; a frame relayed
//      into it WITHOUT a room tag reaches the line tagged `room: inbox:<P>` —
//      never as the line's own. A frame for the line's own id stays untagged.
//   4. A server notice for the profile (its AL-ID change from another device
//      of the profile) reaches the line tagged `for_identity`.
//   5. The profile is not "online" through the line (presence stays its own).
//
// Run: node signaling-server/line-identities.smoke.mjs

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
const TEST_DB = smokeDbPath('line-identities-smoke.db');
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

try {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await settle(100);
  }
  const HASH = 'eudi-hash-3301-line';
  const K = await makeIdentity();
  const P = await makeIdentity();
  const D2 = await makeIdentity();
  const S = await makeIdentity();
  const X = await makeIdentity();
  ok((await post('/eudi/register', await signEudiRegister(K, HASH))).status === 200, 'setup: K registers');
  ok((await post('/fsk/self-set', await signFskSelfSet(K, 12))).status === 200, 'setup: K at 12');
  ok((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', P))).status === 200, 'setup: profile P');
  ok((await post('/eudi/register', await signEudiRegister(S, 'eudi-hash-3301-line-other'))).status === 200, 'setup: a stranger S');

  console.log('--- 2a: no proven line yet ---');
  {
    const l = await line();
    const a = await proveIdentity(l, P);
    ok(a?.type === 'auth_identity_error' && a.error === 'no_proven_line', '2a refused before the line proved its own id');
  }

  console.log('--- 1: a profile on the main line ---');
  const k = await provenLine(K);
  const a1 = await proveIdentity(k, P);
  ok(a1?.type === 'auth_identity_ok' && typeof a1.session_token === 'string' && a1.session_token.length > 20, '1 auth_identity_ok with a token');
  const listP = await post('/identity/list', { eudi_hash: HASH, device_id: P.id }, { 'x-session-token': a1.session_token });
  ok(listP.status === 200 && (listP.json?.linked_identities ?? []).some((r) => r.device_id === P.id)
    && !(listP.json?.linked_identities ?? []).some((r) => r.device_id === K.id), '1 the token stands for P (its own cluster)');

  console.log('--- 2: refusals ---');
  ok((await proveIdentity(k, S))?.error === 'not_own', '2b a stranger is not taken');
  ok((await proveIdentity(k, X))?.error === 'unknown_identity', '2c an id with no row is answered unknown_identity');
  const wrongKey = await proveIdentity(k, P, { signer: K });
  ok(wrongKey?.error === 'invalid_proof', '2d a proof by another key is refused');
  {
    const other = await provenLine(K);
    const foreignProof = await lineProof(other.ws, P, 'auth-identity');
    const answer = Promise.race([k.next('auth_identity_ok'), k.next('auth_identity_error')]);
    k.send({ type: 'auth_identity', ...foreignProof, deviceId: P.id, publicKeyJwk: P.jwk });
    ok((await answer)?.error === 'invalid_proof', '2e a proof bound to another line is refused');
  }

  console.log('--- 3: the inbox room, tagged ---');
  k.send({ type: 'join', roomId: `inbox:${P.id}` });
  k.send({ type: 'join', roomId: `inbox:${K.id}` });
  await settle();
  const sender = await line();
  sender.send({ type: 'join', roomId: `inbox:${P.id}` });
  await settle();
  sender.send({ type: 'smoke_note', n: 1 });
  await settle(600);
  const forP = k.of('smoke_note').find((f) => f.n === 1);
  ok(!!forP && forP.room === `inbox:${P.id}`, '3 a frame into P\'s room arrives tagged with P\'s room');
  const sender2 = await line();
  sender2.send({ type: 'join', roomId: `inbox:${K.id}` });
  await settle();
  sender2.send({ type: 'smoke_note', n: 2 });
  await settle(600);
  const forK = k.of('smoke_note').find((f) => f.n === 2);
  ok(!!forK && forK.room === undefined, '3 a frame for the line\'s own id stays as before (untagged)');

  console.log('--- 4: a server notice for P, tagged ---');
  const body = await signIdentityLink(D2, HASH, { profile_root: P.id });
  body.profile_proof = await profileProof(P, D2.id, HASH, P.id, body.timestamp);
  ok((await post('/identity/link', body)).status === 200, 'setup: D2 joins P');
  const change = await post('/identity/change-al-id', await signAlIdChange(D2));
  ok(change.status === 200, 'setup: D2 changes the profile AL-ID');
  await settle(600);
  const notice = k.of('al_id_changed').find((f) => f.for_identity === P.id);
  ok(!!notice, '4 the notice for P reaches the line tagged for_identity');
  ok(!k.of('al_id_changed').some((f) => !f.for_identity), '4 nothing arrives untagged (as if it were K\'s)');

  console.log('--- 5: presence stays its own ---');
  const watcher = await line();
  const w = watcher.next('auth_ok');
  watcher.send({ type: 'auth', deviceId: S.id, publicKeyJwk: S.jwk, hideOnlineStatus: true, watchIds: [P.id], ...(await signWsAuth(S, watcher.ws)) });
  const wOk = await w;
  ok(!(wOk?.statuses?.[P.id] === 'online' || wOk?.statuses?.[P.id] === true), '5 P is not shown online through K\'s line');
} catch (e) {
  failed++;
  console.error(e?.stack || e);
  console.error(out.slice(-20).join(''));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  await settle(200);
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}
console.log(failed ? `FAILED (${failed})` : 'PASSED');
process.exit(failed ? 1 : 0);
