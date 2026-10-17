// Smoke test 3382af — „Einladen als: Admin" makes the joiner admin.
//
// THE FINDING (full check 3382, tester): founder → Mitglied einladen →
// „Einladen als: Admin" → the joiner is taken in and stands as „Gast" — the
// founder's approval always wrote `role: "guest"`, because the join request
// never said which code it came with. The joiner already sends `invite_code`;
// now the server reads the code's role from the FOUNDER's own code row
// (`inviteRoleForJoin`, live code of exactly this house and addressee) and
// keeps it on the request as `invite_role`; the founder's app takes the
// request in with that role (`joinRequestRole`).
//
// WHAT THIS RUN PINS DOWN (founder F of HOUSE, another founder O of OTHER):
//   R1 a request with F's admin code → F's list row invite_role 'admin'
//   R2 a request with F's guest code → no invite_role (guest)
//   R3 a request with O's code (another house) → no invite_role
//   R4 a request without a code → no invite_role
//   R5 a second knock by R1's requester without a code keeps 'admin'
//
// Run: node signaling-server/space-invite-role.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, signInviteCreate, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-invite-role-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const founder = await makeIdentity();   // FSK 18, founder of HOUSE
const other = await makeIdentity();     // FSK 18, founder of OTHER
const ada = await makeIdentity();       // joins with the admin code
const ben = await makeIdentity();       // joins with the guest code
const cem = await makeIdentity();       // joins with a code of another house
const dan = await makeIdentity();       // joins without a code
const HOUSE = gebundeneHausKennung(founder.id, 'role-house');
const OTHER = gebundeneHausKennung(other.id, 'other-house');
const CODE_ADMIN = 'ADM2N3';
const CODE_GUEST = 'GST4K5';
const CODE_OTHER = 'OTH6R7';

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
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([founder, other, ada, ben, cem, dan].map((i) => [i.id, 18]))),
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
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...JSON_H, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function joinRequest(ident, spaceId, addressee, token, inviteCode) {
  const timestamp = Date.now();
  return post('/join-request', {
    user_id: ident.id, user_name: '', space_id: spaceId, gruender_id: addressee.id, timestamp,
    signature: await sign(ident, `join-request|${ident.id}|${spaceId}|${addressee.id}|${timestamp}`),
    user_public_key_jwk: ident.jwk,
    ...(inviteCode ? { invite_code: inviteCode } : {}),
  }, token ? { 'x-session-token': token } : {});
}
async function openRequests(ident) {
  const ts = Date.now();
  const sig = await sign(ident, `join-requests|${ident.id}|${ts}`);
  const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(ident.jwk) };
  const r = await fetch(`${BASE}/join-requests/${encodeURIComponent(ident.id)}`, { headers: proof });
  return (await r.json().catch(() => ({}))).requests ?? [];
}
async function anchorAs(ident, spaceId) {
  const timestamp = Date.now();
  return post(`/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    gruender_id: ident.id, timestamp, gruender_public_key_jwk: ident.jwk,
    signature: await sign(ident, `space-sub-init|${spaceId}|${ident.id}|${timestamp}`),
  });
}
async function mint(ident, spaceId, code, role) {
  return post('/invite', await signInviteCreate(ident, spaceId, {
    role, code, expiresAt: null, singleUse: false, sealed: 'enc:sc1:FEED', joinIdentity: 'displayName',
  }));
}

let sockets = [];
async function bringOnline(ident) { sockets.push(await online(TEST_PORT, ident)); }
const roleOf = (rows, ident) => rows.find((x) => x.user_id === ident.id && x.space_id === HOUSE && x.status === 'pending')?.invite_role ?? null;

try {
  startServer();
  await waitForReady();
  for (const i of [founder, other, ada, ben, cem, dan]) await bringOnline(i);
  ok((await anchorAs(founder, HOUSE)).status === 200, 'setup: HOUSE anchored');
  ok((await anchorAs(other, OTHER)).status === 200, 'setup: OTHER anchored');
  ok((await mint(founder, HOUSE, CODE_ADMIN, 'admin')).status === 200, 'setup: F\'s admin code');
  ok((await mint(founder, HOUSE, CODE_GUEST, 'guest')).status === 200, 'setup: F\'s guest code');
  ok((await mint(other, OTHER, CODE_OTHER, 'admin')).status === 200, 'setup: O\'s admin code for OTHER');

  ok((await joinRequest(ada, HOUSE, founder, null, CODE_ADMIN)).status === 200, 'setup: Ada asks with the admin code');
  ok((await joinRequest(ben, HOUSE, founder, null, CODE_GUEST)).status === 200, 'setup: Ben asks with the guest code');
  ok((await joinRequest(cem, HOUSE, founder, null, CODE_OTHER)).status === 200, 'setup: Cem asks with O\'s code');
  ok((await joinRequest(dan, HOUSE, founder, null)).status === 200, 'setup: Dan asks without a code');
  let rows = await openRequests(founder);
  ok(roleOf(rows, ada) === 'admin', `R1 admin code → invite_role admin (${roleOf(rows, ada)})`);
  ok(roleOf(rows, ben) === null, `R2 guest code → no invite_role (${roleOf(rows, ben)})`);
  ok(roleOf(rows, cem) === null, `R3 another house's code → no invite_role (${roleOf(rows, cem)})`);
  ok(roleOf(rows, dan) === null, `R4 no code → no invite_role (${roleOf(rows, dan)})`);
  ok((await joinRequest(ada, HOUSE, founder, null)).status === 200, 'setup: Ada knocks again without a code');
  rows = await openRequests(founder);
  ok(roleOf(rows, ada) === 'admin', `R5 a second knock without a code keeps admin (${roleOf(rows, ada)})`);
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
