// 2957dn — a member that is a Haus profile gets the chat keys and the sync ask.
//
// THE FINDING (check 6:P27, dev 89a09485). Since 3301 a person joins a house
// as a Haus profile: a further identity proven on the person's main line
// (`auth_identity`), NOT in `onlineUsers`. `/space-sync` learned that in 3382ag
// (`sendToIdentityLines`), `/space-sender-key-share` and `/space-sync-request`
// did not: a member's chat key never reached such a member, every message of
// the chat stayed unreadable there („Noch keine Nachrichten“ while the writer had
// the chat open), and a profile founder never heard a member's sync ask.
//
//   1. A key envelope for profile P reaches the person's line tagged
//      `for_identity: P` (ANCHOR: the same route still reaches a plain member).
//   2. A sync ask to a house whose founder is profile P reaches the line tagged
//      `for_identity: P`.
//
// Run: node signaling-server/house-profile-key-share.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signEudiRegister, signIdentitySeparate, signWsAuth, lineProof, signFskSelfSet } from './test-child-identity.mjs';
import { gebundeneHausKennung, signiere, verankereHaus, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('house-profile-key-share.db');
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
async function provenLine(ident) {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const frames = [];
  ws.on('message', (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch {} });
  const next = (type, ms = 3000) => new Promise((res) => {
    const seen = frames.length;
    const t = setInterval(() => { const f = frames.slice(seen).find((x) => x.type === type); if (f) { clearInterval(t); clearTimeout(to); res(f); } }, 10);
    const to = setTimeout(() => { clearInterval(t); res(null); }, ms);
  });
  const p = next('auth_ok');
  ws.send(JSON.stringify({ type: 'auth', deviceId: ident.id, publicKeyJwk: ident.jwk, hideOnlineStatus: true, ...(await signWsAuth(ident, ws)) }));
  if ((await p)?.proven !== true) throw new Error(`line for ${ident.id} not proven`);
  return { ws, frames, next, send: (m) => ws.send(JSON.stringify(m)), of: (type) => frames.filter((f) => f.type === type) };
}
async function shareKey(sender, spaceId, channelId, target) {
  const ts = Date.now();
  const payload = { channel_id: channelId, space_id: spaceId, sender_device_id: sender.id, signal_message: { type: 3, body: 'AAAA' } };
  return post('/space-sender-key-share', {
    target_user_id: target.id, payload, timestamp: ts, sender_public_key_jwk: sender.jwk,
    signature: await signiere(sender.priv, `space-sender-key-share|${spaceId}|${sender.id}|${target.id}|${ts}`),
  });
}

const K = await makeIdentity();   // the person
const P = await makeIdentity();   // K's Haus profile
const F = await makeIdentity();   // founder of house 1
const S = await makeIdentity();   // member with the chat key
const M = await makeIdentity();   // plain member (anchor)
const all = [K, P, F, S, M];

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(all.map((x) => [x.id, 18]))) },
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
  const HASH = 'eudi-hash-2957dn';
  ok((await post('/eudi/register', await signEudiRegister(K, HASH))).status === 200, 'setup: K registers');
  ok((await post('/fsk/self-set', await signFskSelfSet(K, 18))).status === 200, 'setup: K at 18');
  ok((await post('/eudi/register', await signEudiRegister(F, HASH + '-f'))).status === 200, 'setup: F registers');
  ok((await post('/fsk/self-set', await signFskSelfSet(F, 18))).status === 200, 'setup: F at 18');
  const sep = await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', P));
  ok(sep.status === 200, `setup: Haus profile P of K (${sep.status})`);

  const HAUS = gebundeneHausKennung(F.id, '2957dn-haus');
  await verankereHaus(BASE, HAUS, F.id, { privateKey: F.priv, publicKeyJwk: F.jwk });
  await publiziereAnwesenheitsListe(BASE, HAUS, F.id, { privateKey: F.priv, publicKeyJwk: F.jwk }, [F.id, S.id, P.id, M.id]);

  const k = await provenLine(K);
  const proof = await lineProof(k.ws, P, 'auth-identity');
  const pOk = k.next('auth_identity_ok');
  k.send({ type: 'auth_identity', ...proof, deviceId: P.id, publicKeyJwk: P.jwk });
  ok((await pOk)?.type === 'auth_identity_ok', 'setup: P is proven on K\'s line');
  const m = await provenLine(M);

  console.log('--- 1: the chat key reaches the profile ---');
  const anchor = await shareKey(S, HAUS, 'ch-neu', M);
  await settle(500);
  ok(anchor.status === 200 && m.of('space_sender_key_share').length === 1, 'ANCHOR: a plain member gets the key envelope');
  const r1 = await shareKey(S, HAUS, 'ch-neu', P);
  await settle(500);
  const got = k.of('space_sender_key_share');
  ok(r1.status === 200 && got.length === 1 && got[0].for_identity === P.id, '1 the envelope for profile P reaches K\'s line tagged for_identity P');
  ok(!got.some((f) => !f.for_identity), '1 nothing arrives untagged (as if it were K\'s own)');

  console.log('--- 2: a sync ask reaches a profile founder ---');
  const HAUS2 = gebundeneHausKennung(P.id, '2957dn-profilhaus');
  await verankereHaus(BASE, HAUS2, P.id, { privateKey: P.priv, publicKeyJwk: P.jwk });
  const ts = Date.now();
  const ask = await post('/space-sync-request', {
    founder_id: P.id, requester_id: S.id, space_id: HAUS2, timestamp: ts, requester_public_key_jwk: S.jwk,
    signature: await signiere(S.priv, `space-sync-request|${HAUS2}|${S.id}|${ts}`),
  });
  await settle(500);
  const asks = k.of('space_sync_request');
  ok(ask.status === 200 && asks.length === 1 && asks[0].for_identity === P.id && asks[0].requester_id === S.id, '2 the ask reaches K\'s line tagged for_identity P');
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
