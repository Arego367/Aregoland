// A single-use invite belongs to its first reader (3005).
//
// THE HOLE (2945 → review 3002): a single-use code was used up only by a join
// request that chose to name it (`invite_code`, optional). A client leaving the
// field out kept the code open, and everybody it was passed on to read the
// house from it.
//
// Now the first proven account that reads the code (`GET /invite/:code`)
// claims it; every other caller gets the answer of an unknown code. The
// claimer's join request uses it up with or without naming it.
//   1. Founder mints a single-use code → 200.
//   2. Reader A looks it up → 200; again → 200 (preview, second look). [core]
//   3. Reader B looks it up → 404 not_found. [core]
//   4. A's join request WITHOUT invite_code → 200, the code row is gone. [core]
//   5. A plain (multi-use) code is claimed by nobody: A and B both read it.
//   6. An unclaimed single-use code is still used up by a request naming it.
//
// Run: node signaling-server/invite-single-use-claim.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online, signInviteCreate } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('invite-single-use-claim.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const SPACE = 'space-single-use-claim';
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const founder = await makeIdentity();
const readerA = await makeIdentity();
const readerB = await makeIdentity();

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.id]: 18, [readerA.id]: 18, [readerB.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function row(code) {
  const db = new Database(TEST_DB, { readonly: true });
  db.pragma('busy_timeout = 5000');
  try { return db.prepare('SELECT short_code, claimed_by FROM invite_registry WHERE short_code = ?').get(code) ?? null; }
  finally { db.close(); }
}

async function mint(code, singleUse) {
  const body = await signInviteCreate(founder, SPACE, {
    role: 'member', code, expiresAt: null, singleUse, sealed: '', joinIdentity: 'displayName',
  });
  const r = await fetch(`${BASE}/invite`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return r.status;
}
async function lookup(token, code) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, { headers: { 'x-session-token': token } });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function joinRequest(ident, token, inviteCode) {
  const timestamp = Date.now();
  const canonical = `join-request|${ident.id}|${SPACE}|${founder.id}|${timestamp}`;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(canonical));
  const r = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: { ...JSON_H, 'x-session-token': token },
    body: JSON.stringify({
      user_id: ident.id, space_id: SPACE, gruender_id: founder.id,
      signature: Buffer.from(sig).toString('base64'), timestamp, user_public_key_jwk: ident.jwk,
      ...(inviteCode ? { invite_code: inviteCode } : {}),
    }),
  });
  return r.status;
}

const sockets = [];
let failed = false;
try {
  await waitForReady();
  sockets.push(await online(TEST_PORT, founder));
  let tokenA = null;
  let tokenB = null;
  sockets.push(await online(TEST_PORT, readerA, { onAuthOk: (m) => { tokenA = m.session_token ?? null; } }));
  sockets.push(await online(TEST_PORT, readerB, { onAuthOk: (m) => { tokenB = m.session_token ?? null; } }));
  if (!tokenA || !tokenB) throw new Error('no session_token from auth_ok');

  const single = 'SNGLA2';
  assertEq(await mint(single, true), 200, '1 single-use code minted');

  assertEq((await lookup(tokenA, single)).status, 200, '2 reader A reads [core]');
  assertEq(row(single)?.claimed_by, readerA.id, '2 claimed by A');
  assertEq((await lookup(tokenA, single)).status, 200, '2 reader A reads again');

  const b = await lookup(tokenB, single);
  assertEq(b.status, 404, '3 reader B → 404 [core]');
  assertEq(b.json?.error, 'not_found', '3 answer of an unknown code');

  assertEq(await joinRequest(readerA, tokenA, null), 200, '4 A asks to join without the code');
  assertEq(row(single), null, '4 code used up [core]');

  const multi = 'MULTB3';
  assertEq(await mint(multi, false), 200, '5 plain code minted');
  assertEq((await lookup(tokenA, multi)).status, 200, '5 A reads the plain code');
  assertEq((await lookup(tokenB, multi)).status, 200, '5 B reads the plain code');
  assertEq(row(multi)?.claimed_by, null, '5 plain code unclaimed');

  const named = 'NAMEC4';
  assertEq(await mint(named, true), 200, '6 second single-use code minted');
  assertEq(await joinRequest(readerB, tokenB, named), 200, '6 B asks naming the unread code');
  assertEq(row(named), null, '6 named code used up');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
