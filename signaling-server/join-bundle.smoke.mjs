// 1291 (step F) — the wire: does the pre-key bundle really travel through the
// join path, in BOTH directions and on BOTH delivery ways?
//
// WHY IT MATTERS. Everything a house sends from one device to another runs
// through `sendSpaceSync` → `encryptSpaceSync` → `establishSession`, and that
// chain needs the other side's pre-key bundle. Joining a house taught none, so
// two people who are only fellow house members had no session and no way to one:
// `sendSpaceSync` answered `no_session` before any `fetch` and not a single
// `POST /space-sync` ever left the founder (1197ad/1197ah).
//
// The meta line (step A–E) fixed that for two members who have the house OPEN at
// the same time. This step takes the simultaneity out: the requester's bundle
// rides in the join request, the founder's in the answer, and BOTH lie in the
// row until they are collected (1220). That is the difference this run measures
// — the collected way has to carry exactly what the live way carries.
//
// WHAT THE SERVER DOES AND WHAT IT DOES NOT. It stores an opaque, size-capped
// string and hands it back to the one party the row is addressed to. It cannot
// judge it: the self-certification hangs on the sender's account key, and a
// verdict of the server's would not count at the receiver anyway (**S17**). This
// is a waiting message between two named parties, not a stock — the row cannot
// be asked anything, you have to hold a proven, open join request with the other
// person to see it at all (185e/1157), and it disappears with the receipt.
//
// Measured here:
//   1. request WITH a bundle  → the founder's list carries it, as an OBJECT.
//   2. answer WITH a bundle   → arrives live on the requester's socket …
//   3. … AND lies in `GET /join-requests/mine` for whoever was closed. This is
//      the case the cover sheet is about.
//   4. nothing carried        → no field anywhere, the join works exactly as
//      before (a bundle must never be a condition for joining).
//   5. oversized              → dropped, and the JOIN STILL GOES THROUGH.
//   6. the receipt takes it with the row — nothing is left lying around.
//
// Run: `node signaling-server/join-bundle.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('join-bundle-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

async function sign(priv, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}

/**
 * A bundle-shaped offer. Deliberately NOT a real libsignal bundle: the server
 * never looks inside, and a run that needed real key material here would be
 * measuring the client's check, which has its own run
 * (`tests/space-join-bundle.smoke.mjs`).
 */
const offerFor = (name, pad = '') => ({
  publicKeyJwk: { kty: 'EC', crv: 'P-256', x: `x-${name}`, y: `y-${name}` },
  bundle: {
    v: 1, deviceId: name, signalIdentityKey: `ik-${name}`, registrationId: 7,
    signedPreKeyId: 1, signedPreKey: `spk-${name}${pad}`, signedPreKeySignature: 'sig',
    accountSig: `acc-${name}`,
  },
});

async function run() {
  const founder = await makeIdentity();
  const joiner = await makeIdentity();
  const quiet = await makeIdentity();   // joins without carrying a bundle
  const bulky = await makeIdentity();   // carries one that is far too big

  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.id]: 18, [joiner.id]: 18, [quiet.id]: 18, [bulky.id]: 18,
      }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(b.toString()));
  child.stderr.on('data', (b) => childOutput.push(b.toString()));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code})\n${childOutput.join('')}`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const SPACE = 'space-1291f';
    const SPACE_QUIET = 'space-1291f-still';
    const SPACE_BULKY = 'space-1291f-gross';

    // Everyone who signs an HTTP call has to be online once (374).
    sockets.push(await online(TEST_PORT, founder));
    const joinerWs = await online(TEST_PORT, joiner);
    sockets.push(joinerWs);
    sockets.push(await online(TEST_PORT, quiet));
    sockets.push(await online(TEST_PORT, bulky));

    // Everything the joiner's socket hears, so the LIVE answer can be read off it.
    const heard = [];
    joinerWs.on('message', (m) => {
      try { heard.push(JSON.parse(m.toString())); } catch { /* not ours */ }
    });

    async function joinRequest(ident, spaceId, bundle) {
      const timestamp = Date.now();
      const canonical = `join-request|${ident.id}|${spaceId}|${founder.id}|${timestamp}`;
      return fetch(`${BASE}/join-request`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: ident.id, user_name: '', space_id: spaceId, gruender_id: founder.id,
          signature: await sign(ident.priv, canonical), timestamp,
          user_public_key_jwk: ident.jwk,
          ...(bundle ? { user_bundle: bundle } : {}),
        }),
      });
    }
    async function founderList() {
      const ts = Date.now();
      const sig = await sign(founder.priv, `join-requests|${founder.id}|${ts}`);
      // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
      const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(founder.jwk) };
      const r = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.id)}`, { headers: proof });
      return (await r.json()).requests ?? [];
    }
    async function respond(userId, spaceId, bundle, action = 'approve') {
      const timestamp = Date.now();
      const canonical = `join-respond|${founder.id}|${userId}|${spaceId}|${action}|${timestamp}`;
      return fetch(`${BASE}/join-request/respond`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId, space_id: spaceId, gruender_id: founder.id, action,
          signature: await sign(founder.priv, canonical), timestamp,
          gruender_public_key_jwk: founder.jwk,
          ...(bundle ? { gruender_bundle: bundle } : {}),
        }),
      });
    }
    async function mine(ident) {
      const ts = Date.now();
      const sig = await sign(ident.priv, `join-requests-mine|${ident.id}|${ts}`);
      // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
      const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(ident.jwk) };
      const r = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(ident.id)}`, { headers: proof });
      return r.json();
    }

    const joinerOffer = offerFor(joiner.id);
    const founderOffer = offerFor(founder.id);

    // ── 1 ────────────────────────────────────────────────────────────────────
    await check('die Anfrage traegt das Buendel — der Gruender bekommt es als Objekt', async () => {
      assertEq((await joinRequest(joiner, SPACE, joinerOffer)).status, 200, 'status');
      const row = (await founderList()).find((r) => r.user_id === joiner.id && r.space_id === SPACE);
      assertTrue(!!row, 'Zeile beim Gruender');
      assertTrue(row.user_bundle && typeof row.user_bundle === 'object', 'user_bundle ist ein Objekt, kein Text');
      assertEq(row.user_bundle.bundle.accountSig, `acc-${joiner.id}`, 'unveraendert durchgereicht');
      assertEq(row.user_bundle.publicKeyJwk.x, `x-${joiner.id}`, 'der Schluessel gehoert dazu');
    });

    // ── 2 ────────────────────────────────────────────────────────────────────
    await check('die Antwort traegt das Buendel des Gruenders — live am offenen Draht', async () => {
      heard.length = 0;
      assertEq((await respond(joiner.id, SPACE, founderOffer)).status, 200, 'status');
      const deadline2 = Date.now() + 2000;
      let msg = null;
      while (Date.now() < deadline2 && !msg) {
        msg = heard.find((m) => m.type === 'join_response' && m.space_id === SPACE) ?? null;
        if (!msg) await new Promise((r) => setTimeout(r, 25));
      }
      assertTrue(!!msg, 'join_response kam an');
      assertTrue(msg.gruender_bundle && typeof msg.gruender_bundle === 'object', 'gruender_bundle ist ein Objekt');
      assertEq(msg.gruender_bundle.bundle.accountSig, `acc-${founder.id}`, 'unveraendert');
    });

    // ── 3 — der Fall, um den es geht ─────────────────────────────────────────
    await check('und sie LIEGT — wer beim Zusagen zu war, holt sie samt Buendel ab', async () => {
      const stand = await mine(joiner);
      const r = (stand.responses ?? []).find((x) => x.space_id === SPACE);
      assertTrue(!!r, 'die Antwort liegt noch da (1220)');
      assertEq(r.action, 'approve', 'Entscheidung');
      assertTrue(r.gruender_bundle && typeof r.gruender_bundle === 'object', 'mit Buendel');
      assertEq(r.gruender_bundle.bundle.accountSig, `acc-${founder.id}`,
               'der abgeholte Weg traegt DASSELBE wie der live');
    });

    // ── 4 ────────────────────────────────────────────────────────────────────
    await check('ohne Buendel bleibt alles wie vorher — kein Feld, kein Fehler', async () => {
      assertEq((await joinRequest(quiet, SPACE_QUIET)).status, 200, 'Anfrage geht durch');
      const row = (await founderList()).find((r) => r.user_id === quiet.id);
      assertTrue(!!row, 'Zeile da');
      assertTrue(!('user_bundle' in row), 'kein user_bundle-Feld');
      assertEq((await respond(quiet.id, SPACE_QUIET)).status, 200, 'Antwort geht durch');
      const r = ((await mine(quiet)).responses ?? []).find((x) => x.space_id === SPACE_QUIET);
      assertTrue(!!r, 'Antwort liegt');
      assertTrue(!('gruender_bundle' in r), 'kein gruender_bundle-Feld');
    });

    // ── 5 ────────────────────────────────────────────────────────────────────
    await check('ein zu grosses Buendel faellt weg — der BEITRITT bleibt', async () => {
      const huge = offerFor(bulky.id, 'X'.repeat(9000));
      assertEq((await joinRequest(bulky, SPACE_BULKY, huge)).status, 200,
               'der Beitritt darf daran nicht scheitern');
      const row = (await founderList()).find((r) => r.user_id === bulky.id);
      assertTrue(!!row, 'die Anfrage steht trotzdem beim Gruender');
      assertTrue(!('user_bundle' in row), 'nur das Buendel ist weg');
    });

    // ── 6 ────────────────────────────────────────────────────────────────────
    await check('die Quittung nimmt das Buendel mit der Zeile mit', async () => {
      const timestamp = Date.now();
      const canonical = `join-request-ack|${joiner.id}|${SPACE}|${timestamp}`;
      const res = await fetch(`${BASE}/join-request/ack`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: joiner.id, space_id: SPACE,
          signature: await sign(joiner.priv, canonical), timestamp,
          user_public_key_jwk: joiner.jwk,
        }),
      });
      assertEq(res.status, 200, 'Quittung angenommen');
      const stand = await mine(joiner);
      assertTrue(!(stand.responses ?? []).some((x) => x.space_id === SPACE),
                 'die Antwort ist weg');
      assertTrue(!(await founderList()).some((r) => r.user_id === joiner.id && r.space_id === SPACE),
                 'und die Zeile beim Gruender auch — mit ihr das Buendel');
    });
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch { /* schon zu */ } }
    child.kill();
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch { /* schon weg */ }
    }
  }
}

await run();
console.log(checksFail === 0
  ? `\nAlle ${checksOk} Pruefungen bestanden.`
  : `\n${checksFail} von ${checksOk + checksFail} Pruefungen fehlgeschlagen.`);
process.exit(checksFail === 0 ? 0 : 1);
