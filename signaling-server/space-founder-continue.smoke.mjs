// 3301 (U1b part b, CEO 3301cl) — `POST /space-founder-continue`: a founder
// continues as another of HIS OWN identities, without a person approving
// here, because the server sees that both are one person.
//
//   1. A signature that is not over this request → 401, nothing moves.
//   2. Two identities of two persons → 403 not_same_person, nothing moves. [core]
//   3. The caller is not the house's anchor → 409 not_anchor. [core]
//   4. The founder and his own profile → 200: our approval of exactly this
//      change (it verifies with the approval key), the anchor on the profile,
//      the FSK approval moved with it and NOT revoked, the invite codes
//      moved. [core]
//   5. The same request again → 409 not_anchor (the anchor has moved).
//   6. The way back (profile → main) works the same.
//
// Run: node signaling-server/space-founder-continue.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto as crypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, signEudiRegister, signIdentitySeparate, signFskSelfSet } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { freigabeCanonical } from './transfer-approval.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-founder-continue-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Our own approval pair — it has nothing to do with the real one.
const approvalPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const approvalKeyB64 = Buffer.from(await crypto.subtle.exportKey('pkcs8', approvalPair.privateKey)).toString('base64');

let child = null;
let childExit = null;
const childOutput = [];
function startServer() {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '', FOUNDER_TRANSFER_SIGNING_KEY: approvalKeyB64 },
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
async function continueAs(spaceId, from, to, { signedFor } = {}) {
  const timestamp = Date.now();
  const canonical = `space-founder-continue|${spaceId}|${from.id}|${to.id}|${timestamp}`;
  return post('/space-founder-continue', {
    space_id: spaceId, old_id: from.id, new_id: to.id, timestamp,
    old_signature: await sign(from, canonical), old_public_key_jwk: from.jwk,
    new_signature: await sign(to, signedFor ?? canonical), new_public_key_jwk: to.jwk,
  });
}
const anchorOf = (spaceId) => withDb((s) => s.prepare(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`).get(spaceId))?.gruender_id ?? null;
const fskRow = (spaceId) => withDb((s) => s.prepare(`SELECT gruender_id, revoked_at FROM fsk_approved_spaces WHERE space_id = ?`).get(spaceId)) ?? null;
const inviteFounder = (code) => withDb((s) => s.prepare(`SELECT founder_id FROM invite_registry WHERE short_code = ?`).get(code))?.founder_id ?? null;

try {
  startServer();
  await waitForReady();
  const HASH = 'eudi-hash-3301-founder-continue';
  const K = await makeIdentity();   // the founder (main)
  const P = await makeIdentity();   // his profile
  const X = await makeIdentity();   // another person
  const XP = await makeIdentity();  // that person's profile
  for (const [who, hash] of [[K, HASH], [X, `${HASH}-other`]]) {
    assertEq((await post('/eudi/register', await signEudiRegister(who, hash))).status, 200, 'setup: register');
    assertEq((await post('/fsk/self-set', await signFskSelfSet(who, 18))).status, 200, 'setup: level');
  }
  assertEq((await post('/identity/separate', await signIdentitySeparate(K, HASH, 'create', P))).status, 200, 'setup: K has profile P');
  assertEq((await post('/identity/separate', await signIdentitySeparate(X, `${HASH}-other`, 'create', XP))).status, 200, 'setup: X has profile XP');

  const S = gebundeneHausKennung(K.id, 'founder-continue-3301');
  const T = gebundeneHausKennung(X.id, 'founder-continue-3301-x');
  const now = new Date().toISOString();
  withDb((s) => {
    s.prepare(`INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(S, K.id, now, now);
    s.prepare(`INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(T, X.id, now, now);
    s.prepare(`INSERT INTO fsk_approved_spaces (space_id, fsk_stufe, freischaltcode, code_erstellt_am, code_gueltig_bis, code_eingeloest, letzter_heartbeat, gruender_id)
               VALUES (?, 12, 'code', ?, ?, 1, ?, ?)`).run(S, now, now, now, K.id);
    s.prepare(`INSERT INTO invite_registry (short_code, space_id, founder_id, created_at, last_heartbeat) VALUES ('ABC3301', ?, ?, ?, ?)`).run(S, K.id, now, now);
  });

  await check('1. a signature over another request → 401, nothing moves', async () => {
    const r = await continueAs(S, K, P, { signedFor: 'space-founder-continue|other' });
    assertEq(r.status, 401, 'status');
    assertEq(anchorOf(S), K.id, 'anchor');
  });

  await check('2. two persons → 403 not_same_person [core]', async () => {
    const r = await continueAs(S, K, XP);
    assertEq(r.status, 403, 'status');
    assertEq(r.json?.error, 'not_same_person', 'error');
    assertEq(anchorOf(S), K.id, 'anchor');
  });

  await check('3. not the anchor of the house → 409 not_anchor [core]', async () => {
    const r = await continueAs(T, K, P);
    assertEq(r.status, 409, 'status');
    assertEq(r.json?.error, 'not_anchor', 'error');
    assertEq(anchorOf(T), X.id, 'anchor of the other house');
  });

  await check('4. the founder and his own profile → approval, anchor, FSK approval and invites move [core]', async () => {
    const r = await continueAs(S, K, P);
    assertEq(r.status, 200, 'status');
    const a = r.json?.approval;
    assertEq(a?.space_id, S, 'approval house');
    assertEq(a?.old_founder_id, K.id, 'approval old');
    assertEq(a?.new_founder_id, P.id, 'approval new');
    const okSig = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, approvalPair.publicKey,
      Buffer.from(a.signature, 'base64'), new TextEncoder().encode(freigabeCanonical(a)));
    assertEq(okSig, true, 'approval signature');
    assertEq(anchorOf(S), P.id, 'anchor');
    assertEq(fskRow(S)?.gruender_id, P.id, 'FSK approval founder');
    assertEq(fskRow(S)?.revoked_at ?? null, null, 'FSK approval not revoked');
    assertEq(inviteFounder('ABC3301'), P.id, 'invite founder');
  });

  await check('5. the same request again → 409 not_anchor', async () => {
    const r = await continueAs(S, K, P);
    assertEq(r.status, 409, 'status');
  });

  await check('6. the way back (profile → main) works the same', async () => {
    const r = await continueAs(S, P, K);
    assertEq(r.status, 200, 'status');
    assertEq(anchorOf(S), K.id, 'anchor back');
    assertEq(fskRow(S)?.revoked_at ?? null, null, 'still not revoked');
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
