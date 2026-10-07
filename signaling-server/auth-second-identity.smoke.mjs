// Cover sheet 1820 — a SECOND `auth` on an open line leaves nothing of the
// first identity behind.
//
// THE FINDING (noticed at 1377, then driven on a started server, three runs,
// each the same): a line signs in proven as A, sends a second `auth` as X on
// the same line, and is closed. A third party then asks about A:
//   control („only sign in and close")  → after the close no key for A — right.
//   with a second `auth`                → A's key still there, for good.
// Cause, read in the code: the `auth` branch set `presenceId = deviceId` anew
// and left the line standing in `onlineUsers[<old id>]`. The cleanup at the end
// of the line only knew the NEW id, so the closed socket held the old set full
// for ever: A never went offline, and because the set never ran empty,
// `sessionsByDeviceId[A]` and `onlineIdentityKeys[A]` were never dropped either
// — measured: even a LATER, clean session of A closed without letting the key
// go (H4 below).
//
// WHAT IT DID NOT COST — measured before the repair, because the cover sheet
// asked for it first: a message. `deliverLiveOnly` skips a socket whose
// `readyState` is not 1, counts nothing as delivered and answers
// `delivered: false`; the sender keeps its outbox and repeats (P16). So the
// leftover entry cost the presence answer and the live identity key that goes
// with it (374: it travels only while the human is online), not delivery. The
// `delivered` halves below hold that measurement down.
//
// THE REPAIR: `releaseConnectionIdentity` in server.js — the one place that
// takes a line out of the identity tables. The end of the line calls it, and
// the `auth` branch calls it before it writes a new identity over the old one.
// Not a second copy of those steps beside the first: having two was the bug.
//
// WHAT IS NAILED DOWN HERE (over the wire only — no identifier of ours is
// touched). Every check carries its anchor in the same run: an absence stands
// beside the proof that the same instrument does swing.
//   H1  control „only sign in and close": key and `delivered` while open, both
//       gone after the close. The instrument can see both states.
//   H2  the finding, while the line is STILL OPEN: after the second `auth` the
//       old identity is already out of the tables — and the new one is IN them
//       in the same breath (the release must not eat the new registration).
//   H3  after the close nothing of either is left.
//   H4  the leftover outlived its line: a LATER, clean session of the old id
//       goes offline properly. This is where the old code failed for good.
//   H5  an UNPROVEN second `auth` releases the old identity just as much —
//       otherwise the leftover simply came in through the easier door.
//   H6  a re-`auth` with the SAME identity does not knock the line offline:
//       release and re-registration are one uninterrupted stretch.
//   H7  a second, independent line of the same identity carries it on when the
//       first re-`auth`s away — and only its own close ends it.
//
// The reason the asker needs for `statuses`/`keys`/`delivered` (1377f) is the
// same account here: each target shares its EUDI anchor with its own askers
// (`/identity/link`). It lives in the database, so it holds for an online and
// an offline target alike, and it drags no second line into the measurement.
// (Until 2952jl this was the public directory, which is gone.) One account PER
// TARGET and not one for all: `deliverLiveOnly` falls back to an online sibling
// device of the target, so a target sharing its account with another target
// would read `delivered: true` through that one.
//
// Run: `node signaling-server/auth-second-identity.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signIdentityLink, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('auth-second-identity.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const sockets = [];
const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');

// ── The people of this run ───────────────────────────────────────────────────
// All levels stand BEFORE the start (`AREGOLAND_ACCOUNT_FSK`) — the server
// reads them once.
const ctrl = await makeIdentity();      // H1: only signs in and closes
const first = await makeIdentity();     // H2/H3/H4: the identity that is left behind
const second = await makeIdentity();    // H2/H3: the identity of the second `auth`
const firstU = await makeIdentity();    // H5: the same over an unproven second `auth`
const secondU = await makeIdentity();
const same = await makeIdentity();      // H6: re-`auth` under its own identity
const twoLines = await makeIdentity();  // H7: two lines at once
const away = await makeIdentity();      // H7: where line 1 goes

const TARGETS = [ctrl, first, second, firstU, secondU, same, twoLines, away];
// The third parties who ask: THREE per target, each a device of the target's
// account (that is their reason). A pool and not one: `/sym-pairing` brakes at
// 10 per minute per sender, and the run asks about one target up to six times
// — one asker would measure the brake instead of the tables (it answers 429,
// not `delivered`). Which of them asks decides nothing: each is proven, none
// of them is ever a target.
const ASKERS_PER_TARGET = 3;
const askersOf = new Map();
for (const target of TARGETS) {
  const own = [];
  for (let i = 0; i < ASKERS_PER_TARGET; i++) own.push(await makeIdentity());
  askersOf.set(target.id, own);
}
const askers = [...askersOf.values()].flat();
const LEVELS = Object.fromEntries([...askers, ...TARGETS].map((i) => [i.id, 18]));

const askerNr = new Map();
function nextAsker(targetId) {
  const own = askersOf.get(targetId);
  if (!own) throw new Error(`no askers for ${targetId}`);
  const nr = askerNr.get(targetId) ?? 0;
  askerNr.set(targetId, nr + 1);
  return own[nr % own.length];
}

/**
 * Signs a line in. `ws` given = a SECOND `auth` on a line that is already
 * running. The proof is built by `lineProof` on this very line (2955bs).
 */
async function signIn(identity, fields = {}, { proven = true, ws = null } = {}) {
  if (!ws) {
    ws = new WebSocket(WS_URL);
    sockets.push(ws);
    ws._inbox = [];
    ws.on('message', (m) => { try { ws._inbox.push(JSON.parse(m.toString())); } catch {} });
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  }
  const before = ws._inbox.length;
  const frame = {
    type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk,
    hideOnlineStatus: true, watchIds: [], ...fields,
  };
  if (proven) {
    // 2955bs: only the line-bound session proof (`auth_v: 3`) counts — a fresh
    // nonce from THIS line per `auth`, also for a second `auth` on it.
    Object.assign(frame, await lineProof(ws, identity, 'auth'));
  }
  ws.send(JSON.stringify(frame));
  const deadline = Date.now() + 5000;
  let authOk = null;
  while (!authOk && Date.now() < deadline) {
    authOk = ws._inbox.slice(before).find((m) => m.type === 'auth_ok') || null;
    if (!authOk) await wait(20);
  }
  if (!authOk) throw new Error('deadline: no auth_ok');
  return { ws, authOk };
}

async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...JSON_H, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

/** An asker's snapshot: a fresh line for this one question, closed again. */
async function snapshot(targetId) {
  const l = await signIn(nextAsker(targetId), { watchIds: [targetId] });
  try { l.ws.close(); } catch {}
  await wait(150);
  return l.authOk;
}
/**
 * Does the server still hold this identity's live key (`onlineIdentityKeys`)?
 * Asked through a signed request that carries NO key: `verifyIdentityOwnership`
 * then accepts only the key the line proved. (2943 B MED 12: the presence
 * snapshot hands out the last PROVEN key even after the line closed — on
 * purpose, so a key no longer tells who is online — so it is no instrument
 * for the line any more.)
 */
async function hasKey(identity) {
  const timestamp = Date.now();
  const signature = await sign(identity.priv, `contact-request-policy|${identity.id}|0|${timestamp}`);
  const r = await post('/contact-request-policy', { deviceId: identity.id, accept: false, signature, timestamp });
  if (r.status !== 200 && r.status !== 401) throw new Error(`unexpected ${r.status} — instrument broken`);
  return r.status === 200;
}

function sharePayload(identity) {
  return Buffer.from(JSON.stringify({
    v: 1, deviceId: identity.id, displayName: '', publicKeyJwk: identity.jwk,
    exp: Date.now() + 86_400_000, n: `n-${identity.id}-${Math.random()}`,
  })).toString('base64');
}
/** `delivered` of a contact envelope — that is `onlineUsers` plus `deliverLiveOnly`. */
async function deliveredTo(targetId) {
  const ts = Date.now();
  const from = nextAsker(targetId);
  const r = await post(`/sym-pairing/${encodeURIComponent(targetId)}`, {
    payload: sharePayload(from), timestamp: ts,
    signature: await sign(from.priv, `sym-pairing|${from.id}|${targetId}|${ts}`),
  });
  if (r.status !== 202) throw new Error(`/sym-pairing answered ${r.status}`);
  return r.json?.delivered;
}

/** Both instruments at once: the key (`onlineIdentityKeys`) and `delivered` (`onlineUsers`). */
async function state(identity) {
  return { key: await hasKey(identity), delivered: await deliveredTo(identity.id) };
}
function assertState(got, key, delivered, label) {
  assertEq(got.key, key, `${label}: key`);
  assertEq(got.delivered, delivered, `${label}: delivered`);
}

/** Anchors a target and its askers in one account — that is the askers' reason for it. */
async function shareAccount(target, nr) {
  const l = await signIn(target);
  const hash = `eudi-hash-1820-${nr}`;
  for (const identity of [target, ...askersOf.get(target.id)]) {
    const r = await post('/identity/link', await signIdentityLink(identity, hash, { device_name: 'Device' }));
    assertEq(r.status, 200, `setup: /identity/link for ${identity.id}`);
  }
  try { l.ws.close(); } catch {}
  await wait(350);
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(LEVELS),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(b.toString()));
  child.stderr.on('data', (b) => childOutput.push(b.toString()));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`server exited at start (code=${childExit.code}, signal=${childExit.signal})\n${childOutput.join('')}`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await wait(100);
    }
    if (!ready) throw new Error(`server not ready\n${childOutput.join('')}`);

    // The hand-set level only reaches the database with the first `auth`
    // (`applyManualAccountFsk`), and the first `auth` also gives each asker its
    // account row. So each asker signs in once, and goes again.
    for (const identity of askers) {
      const l = await signIn(identity);
      try { l.ws.close(); } catch {}
    }
    await wait(400);

    // Every target needs its reason. The askers themselves are never targets.
    for (const [nr, identity] of TARGETS.entries()) await shareAccount(identity, nr);

    // ── H1: the control, and the proof that the instrument swings ───────────
    await check('H1 only sign in and close: online → key and delivered; closed → neither', async () => {
      const l = await signIn(ctrl);
      assertEq(l.authOk.proven, true, 'setup: the control line is proven');
      await wait(200);
      assertState(await state(ctrl), true, true, 'while open');
      try { l.ws.close(); } catch {}
      await wait(500);
      assertState(await state(ctrl), false, false, 'after the close');
    });

    // ── H2/H3: the finding ─────────────────────────────────────────────────
    await check('H2 second `auth` on the open line: the old identity is out, the new one is in', async () => {
      const l = await signIn(first);
      assertEq(l.authOk.proven, true, 'setup: the line is proven as the first identity');
      await wait(200);
      assertState(await state(first), true, true, 'anchor: before the second `auth`');

      const l2 = await signIn(second, {}, { ws: l.ws });
      assertEq(l2.authOk.proven, true, 'setup: the second `auth` is proven too');
      await wait(200);
      assertState(await state(first), false, false, 'the old identity, line still open');
      assertState(await state(second), true, true, 'the new identity, same breath');
    });
    await check('H3 and after the close nothing of either is left', async () => {
      for (const ws of sockets) { try { ws.close(); } catch {} }
      await wait(500);
      assertState(await state(first), false, false, 'the old identity');
      assertState(await state(second), false, false, 'the new identity');
    });
    await check('H4 the leftover outlived its line: a later, clean session of the old identity ends properly', async () => {
      const l = await signIn(first);
      await wait(200);
      assertState(await state(first), true, true, 'anchor: the clean session is online');
      try { l.ws.close(); } catch {}
      await wait(500);
      assertState(await state(first), false, false, 'after the close');
    });

    // ── H5: the easier door ────────────────────────────────────────────────
    await check('H5 an UNPROVEN second `auth` releases the old identity just as much', async () => {
      const l = await signIn(firstU);
      await wait(200);
      assertState(await state(firstU), true, true, 'anchor: before the second `auth`');
      const l2 = await signIn(secondU, {}, { proven: false, ws: l.ws });
      assertEq(l2.authOk.proven, false, 'setup: this second `auth` really is unproven');
      await wait(200);
      assertState(await state(firstU), false, false, 'the old identity, line still open');
      // An unproven session gets no entry of its own — otherwise the release
      // would only have moved the leftover to another id.
      assertState(await state(secondU), false, false, 'the unproven identity gets nothing');
      try { l.ws.close(); } catch {}
      await wait(400);
      assertState(await state(firstU), false, false, 'after the close');
    });

    // ── H6: a re-`auth` under the same identity must not cost anything ─────
    await check('H6 re-`auth` with the SAME identity keeps the line online', async () => {
      const l = await signIn(same);
      await wait(200);
      assertState(await state(same), true, true, 'anchor: after the first `auth`');
      await signIn(same, {}, { ws: l.ws });
      await wait(200);
      assertState(await state(same), true, true, 'after the second `auth` with the same identity');
      try { l.ws.close(); } catch {}
      await wait(500);
      assertState(await state(same), false, false, 'and the close still ends it');
    });

    // ── H7: two lines of one identity ──────────────────────────────────────
    await check('H7 a second line carries the identity on — and only its own close ends it', async () => {
      const a = await signIn(twoLines);
      const b = await signIn(twoLines);
      await wait(200);
      assertState(await state(twoLines), true, true, 'anchor: both lines up');
      await signIn(away, {}, { ws: a.ws });   // line 1 re-`auth`s away
      await wait(200);
      assertState(await state(twoLines), true, true, 'line 2 carries it on');
      assertState(await state(away), true, true, 'and line 1 is the new identity now');
      try { b.ws.close(); } catch {}
      await wait(500);
      assertState(await state(twoLines), false, false, 'line 2 closed → offline');
      try { a.ws.close(); } catch {}
      await wait(400);
      assertState(await state(away), false, false, 'line 1 closed → offline');
    });
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch {} }
    await wait(200);
    child.kill('SIGKILL');
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }

  console.log(`\n${checksOk} green, ${checksFail} red`);
  if (checksFail > 0) process.exit(1);
}

await run();
