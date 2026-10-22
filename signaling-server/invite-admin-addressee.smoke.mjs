// Smoke test 3510en (CEO 3510em) — an admin's invite code names the house's
// founder as its addressee, the admin only as its issuer.
//
// THE FINDING (3510do): an admin laid codes under its own device id; the
// request with such a code lay with the admin, whose app shows no join
// request, and the newcomer anchored the admin as the house's founder. Now
// `POST /invite` takes `addresseeId` — only the house's stored founder account
// — and keeps the signer as `issuer_id`; the lookup names the founder; a code
// laid the old way is moved to the founder when it is read.
//
// WHAT THIS RUN PINS DOWN (founder F of HOUSE, admin A, stranger S):
//   E1 A's code with addresseeId F → taken; the lookup names F
//   E2 a request with it lies with F (his list), not with A
//   E3 addresseeId someone other than the founder → refused, nothing laid
//   E4 the issuer withdraws its code; the addressee cannot (not the issuer)
//   E5 a code A laid the old way (no addresseeId) → the lookup names F, a
//      request with it lies with F
//   E6 F's own code is unchanged: lookup names F, F withdraws it
//
// Run: node signaling-server/invite-admin-addressee.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signInviteCreate, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('invite-admin-addressee-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const founder = await makeIdentity();
const admin = await makeIdentity();
const stranger = await makeIdentity();
const joe = await makeIdentity();   // joins with A's code
const kim = await makeIdentity();   // joins with A's old-way code
const all = [founder, admin, stranger, joe, kim];
const HOUSE = gebundeneHausKennung(founder.id, 'admin-code-house');

let failed = 0;
function ok(cond, label) {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed++;
}

let child = null;
let childExit = null;
const childOutput = [];
function startServer() {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries(all.map((i) => [i.id, 18]))),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
async function waitForReady() {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server exited on start (code=${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
async function sign(ident, data) {
  const sig = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function post(path, body, headers = {}, method = 'POST') {
  const r = await fetch(`${BASE}${path}`, { method, headers: { ...JSON_H, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const tokens = {};
async function lookup(code, who) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, { headers: { 'x-session-token': tokens[who.id] } });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function joinRequest(ident, addresseeId, inviteCode) {
  const timestamp = Date.now();
  return post('/join-request', {
    user_id: ident.id, user_name: '', space_id: HOUSE, gruender_id: addresseeId, timestamp,
    signature: await sign(ident, `join-request|${ident.id}|${HOUSE}|${addresseeId}|${timestamp}`),
    user_public_key_jwk: ident.jwk, invite_code: inviteCode,
  });
}
async function openRequests(ident) {
  const ts = Date.now();
  const sig = await sign(ident, `join-requests|${ident.id}|${ts}`);
  const r = await fetch(`${BASE}/join-requests/${encodeURIComponent(ident.id)}`, { headers: {
    'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(ident.jwk) } });
  return (await r.json().catch(() => ({}))).requests ?? [];
}
async function withdraw(ident, code) {
  const timestamp = Date.now();
  return post(`/invite/${code}`, { founderId: ident.id, timestamp, founder_public_key_jwk: ident.jwk,
    signature: await sign(ident, `invite-delete|${code}|${ident.id}|${timestamp}`) }, {}, 'DELETE');
}
const mint = async (ident, code, extra = {}) => post('/invite', await signInviteCreate(ident, HOUSE, {
  role: 'guest', code, expiresAt: null, singleUse: false, sealed: 'enc:sc1:FEED', joinIdentity: 'displayName', ...extra,
}));
const sockets = [];

try {
  startServer();
  await waitForReady();
  for (const i of all) sockets.push(await online(TEST_PORT, i, { onAuthOk: (m) => { tokens[i.id] = m.session_token; } }));
  {
    const timestamp = Date.now();
    const r = await post(`/spaces/${encodeURIComponent(HOUSE)}/subscription`, {
      gruender_id: founder.id, timestamp, gruender_public_key_jwk: founder.jwk,
      signature: await sign(founder, `space-sub-init|${HOUSE}|${founder.id}|${timestamp}`),
    });
    ok(r.status === 200, 'setup: HOUSE anchored');
  }

  ok((await mint(admin, 'ADM3N4', { addresseeId: founder.id })).status === 200, 'E1 A\'s code with the founder as addressee is taken');
  const l1 = await lookup('ADM3N4', joe);
  ok(l1.status === 200 && l1.json?.founderId === founder.id, `E1 the lookup names the founder (${l1.json?.founderId === admin.id ? 'the admin' : l1.json?.founderId})`);
  ok((await joinRequest(joe, founder.id, 'ADM3N4')).status === 200, 'setup: Joe asks the founder with A\'s code');
  ok((await openRequests(founder)).some((x) => x.user_id === joe.id && x.space_id === HOUSE), 'E2 the request lies with the founder');
  ok(!(await openRequests(admin)).some((x) => x.user_id === joe.id), 'E2 … not with the admin');

  const bad = await mint(admin, 'BAD5P6', { addresseeId: stranger.id });
  ok(bad.status === 403 && bad.json?.error === 'addressee_not_founder', `E3 an addressee other than the founder → refused (${bad.status})`);
  ok((await lookup('BAD5P6', joe)).status === 404, 'E3 … nothing laid');

  ok((await withdraw(founder, 'ADM3N4')).status === 403, 'E4 the addressee cannot withdraw A\'s code');
  ok((await withdraw(admin, 'ADM3N4')).status === 200 && (await lookup('ADM3N4', kim)).status === 404, 'E4 the issuer withdraws it');

  ok((await mint(admin, 'OLD7Q8')).status === 200, 'setup: A lays a code the old way (its own id as addressee)');
  const l5 = await lookup('OLD7Q8', kim);
  ok(l5.status === 200 && l5.json?.founderId === founder.id, 'E5 read now, it names the founder');
  ok((await joinRequest(kim, founder.id, 'OLD7Q8')).status === 200 && (await openRequests(founder)).some((x) => x.user_id === kim.id), 'E5 a request with it lies with the founder');
  ok((await withdraw(admin, 'OLD7Q8')).status === 200, 'E5 the admin stays its issuer (withdraws it)');

  ok((await mint(founder, 'OWN9R2')).status === 200, 'setup: the founder\'s own code');
  const l6 = await lookup('OWN9R2', kim);
  ok(l6.json?.founderId === founder.id && (await withdraw(founder, 'OWN9R2')).status === 200, 'E6 the founder\'s own code: names him, he withdraws it');
} catch (err) {
  failed++;
  console.error('\n' + (err?.stack || err));
  for (const [s, l] of childOutput.slice(-25)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  try { child?.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
console.log(failed ? `\n${failed} failed.` : '\nALL PASS');
process.exit(failed ? 1 : 0);
