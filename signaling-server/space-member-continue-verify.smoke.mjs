// 3005x — `POST /space-member-continue/verify`: before the founder's device
// applies a member's continuation (`space-member-continue.ts`), the server
// says whether the two identities of the statement are ONE person. Read-only.
//
//   1. A member and his own profile → 200 ok. [core]
//   2. A member and another person's identity → 403 not_same_person. [core]
//   3. A broken half (signature over another statement, or a foreign account
//      key in the cert) → 401 invalid_statement. [core]
//   4. Asked by someone who is not the house's anchor → 403 not_anchor; a
//      request signature over something else → 401; a stale request → 401.
//   5. A statement older than 30 days → 401 statement_expired.
//
// Run: node signaling-server/space-member-continue-verify.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto as crypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, signEudiRegister, signIdentitySeparate, signFskSelfSet } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-member-continue-verify-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let child = null;
let childExit = null;
const childOutput = [];
function startServer() {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
async function stopServer() {
  if (!child || childExit) return;
  const exited = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
  if (!childExit) { child.kill('SIGKILL'); await exited; }
}
async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (code=${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
let checksOk = 0, checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  sdb.pragma('busy_timeout = 5000');
  try { return fn(sdb); } finally { sdb.close(); }
}
async function sign(ident, data) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
// One identity's half: its device key certifies its account key, the account
// key signs the statement (as `account-key-cert.ts` / `signSide` do).
async function side(ident, canonical, { certFor } = {}) {
  const acc = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const accJwk = await crypto.subtle.exportKey('jwk', acc.publicKey);
  const certJwk = certFor ?? accJwk;
  const cert = await sign(ident, 'aregoland-account-key-cert:v1:' + JSON.stringify({ kty: certJwk.kty, crv: certJwk.crv, x: certJwk.x, y: certJwk.y }));
  const sig = Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, acc.privateKey, new TextEncoder().encode(canonical))).toString('base64');
  return { device_id: ident.id, identity_public_key_jwk: ident.jwk, account_key_jwk: accJwk, account_key_cert: cert, account_signature: sig };
}
async function statementOf(spaceId, from, to, { at = Date.now(), nextSignedFor, foreignCert } = {}) {
  const canonical = `space-member-continue|${spaceId}|${from.id}|${to.id}|${at}`;
  const other = foreignCert ? await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).publicKey) : undefined;
  return {
    kind: 'space-member-continue', v: 1, space_id: spaceId, at,
    old: await side(from, canonical),
    next: await side(to, nextSignedFor ?? canonical, { certFor: other }),
    next_name: 'x',
  };
}
async function verifyAs(caller, statement, { timestamp = Date.now(), signedFor } = {}) {
  const canonical = `space-member-continue-verify|${caller.id}|${statement.space_id}|${statement.old.device_id}|${statement.next.device_id}|${statement.at}|${timestamp}`;
  return post('/space-member-continue/verify', {
    caller_id: caller.id, timestamp, signature: await sign(caller, signedFor ?? canonical), public_key_jwk: caller.jwk, statement,
  });
}

try {
  startServer();
  await waitForReady();
  const HASH = 'eudi-hash-3005x-member-continue';
  const F = await makeIdentity();   // the founder
  const M = await makeIdentity();   // the member (main)
  const P = await makeIdentity();   // his profile
  const X = await makeIdentity();   // another person (e.g. a child the founder never admitted)
  for (const [who, hash] of [[F, `${HASH}-founder`], [M, HASH], [X, `${HASH}-other`]]) {
    assertEq((await post('/eudi/register', await signEudiRegister(who, hash))).status, 200, 'setup: register');
    assertEq((await post('/fsk/self-set', await signFskSelfSet(who, 18))).status, 200, 'setup: level');
  }
  assertEq((await post('/identity/separate', await signIdentitySeparate(M, HASH, 'create', P))).status, 200, 'setup: M has profile P');
  const S = gebundeneHausKennung(F.id, 'member-continue-3005x');
  const now = new Date().toISOString();
  withDb((s) => s.prepare(`INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(S, F.id, now, now));

  await check('1. the member and his own profile → 200 ok [core]', async () => {
    const r = await verifyAs(F, await statementOf(S, M, P));
    assertEq(r.status, 200, 'status');
    assertEq(r.json?.ok, true, 'ok');
    const back = await verifyAs(F, await statementOf(S, P, M));
    assertEq(back.status, 200, 'the way back');
  });

  await check('2. the member and another person → 403 not_same_person [core]', async () => {
    const r = await verifyAs(F, await statementOf(S, M, X));
    assertEq(r.status, 403, 'status');
    assertEq(r.json?.error, 'not_same_person', 'error');
  });

  await check('3. a broken half → 401 invalid_statement [core]', async () => {
    const a = await verifyAs(F, await statementOf(S, M, P, { nextSignedFor: `space-member-continue|${S}|other` }));
    assertEq(a.status, 401, 'status (signature over another statement)');
    assertEq(a.json?.error, 'invalid_statement', 'error');
    const b = await verifyAs(F, await statementOf(S, M, P, { foreignCert: true }));
    assertEq(b.json?.error, 'invalid_statement', 'error (cert of a foreign account key)');
    const st = await statementOf(S, M, P);
    const c = await verifyAs(F, { ...st, next: { ...st.next, identity_public_key_jwk: X.jwk } });
    assertEq(c.json?.error, 'invalid_statement', 'error (a key that is not the id)');
  });

  await check('4. only the anchor asks, signed and fresh', async () => {
    const st = await statementOf(S, M, P);
    const a = await verifyAs(M, st);
    assertEq(a.status, 403, 'status (not the anchor)');
    assertEq(a.json?.error, 'not_anchor', 'error');
    const b = await verifyAs(F, st, { signedFor: 'space-member-continue-verify|other' });
    assertEq(b.json?.error, 'invalid_signature', 'error (signature over another request)');
    const c = await verifyAs(F, st, { timestamp: Date.now() - 10 * 60 * 1000 });
    assertEq(c.json?.error, 'timestamp_skew', 'error (stale request)');
  });

  await check('5. a statement older than 30 days → statement_expired', async () => {
    const r = await verifyAs(F, await statementOf(S, M, P, { at: Date.now() - 31 * 24 * 60 * 60 * 1000 }));
    assertEq(r.json?.error, 'statement_expired', 'error');
  });
} catch (e) {
  checksFail++;
  console.error(e.message);
  for (const [k, t] of childOutput.slice(-30)) console.error(k, t.trimEnd());
} finally {
  await stopServer();
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
console.log(`${checksOk} checks passed, ${checksFail} failed.`);
process.exit(checksFail ? 1 : 0);
