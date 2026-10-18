// Smoke test 2945t — FSK gates on the LOADING paths, server-side.
//
// Aras' rule: content marked for a higher FSK must not even be LOADED by a
// lower-FSK account, and the server age gate applies to EVERY registered house.
// Before 2945t several paths handed out a house's content (or relayed its keys)
// without asking the gate at all. This run pins down each of them, with a
// counter-check from an account that is old enough — a run that only checks the
// refusal would also be green with a generally broken endpoint.
//
//   I. GET /invite/:code — no session → 401 `session_required`; an account
//      below the house's level → exactly the answer of an unknown code (404
//      `not_found`, same body); FSK 18 non-founder → 200.
//   R. POST /join-request/respond — an approval to a requester below the
//      house's level is refused (403 `fsk_zu_niedrig`) and nothing reaches him;
//      GET /join-requests/mine does not hand out the house to him either.
//   K. POST /space-sender-key-share — without `space_id` → 400
//      `space_id_required`; 2945ai: a key to a target below the floor arrives
//      like one to an adult (who is in the house stays in, Aras 2943af).
//   S. POST /space-sync-request — 2945ai: an account below the floor goes
//      through like an adult (no age gate on house traffic any more).
//
// The house is anchored by an FSK-18 founder (POST /spaces/:id/subscription)
// and therefore stands at {18}; the "too young" account is FSK 16 — the closest
// level below, so a gate that compares with the wrong bound shows up here.
//
// Run: `node signaling-server/fsk-load-gates.smoke.mjs` (starts its own server
// subprocess on a free port with its own DB).

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online, signInviteCreate } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-load-gates-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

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

async function sign(ident, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...JSON_H, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function getInvite(code, token) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, token ? { headers: { 'x-session-token': token } } : {});
  return { status: r.status, text: await r.text() };
}

// Identities BEFORE the server start: their ids go into the hand list it reads.
const founder = await makeIdentity(); // FSK 18 — anchors the house
const adult = await makeIdentity();   // FSK 18 — not the founder, old enough
const young = await makeIdentity();   // FSK 16 — just below the house's {18}

const HOUSE = gebundeneHausKennung(founder.id, 'fsk-load-gates');

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.id]: 18, [adult.id]: 18, [young.id]: 16 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

const sockets = {};
const tokens = {};
const inbox = { adult: [], young: [] };
async function bringOnline(ident, label, fsk) {
  const ws = await online(TEST_PORT, ident, { fsk, onAuthOk: (m) => { tokens[label] = m.session_token; } });
  sockets[label] = ws;
  if (inbox[label]) ws.on('message', (m) => { try { inbox[label].push(JSON.parse(m.toString())); } catch {} });
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  try {
    const deadline = Date.now() + 8000;
    let ready = false;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`server exited on start (code=${childExit.code}, signal=${childExit.signal})`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await pause(100);
    }
    if (!ready) throw new Error('server not ready');

    await bringOnline(founder, 'founder', 18);
    await bringOnline(adult, 'adult', 18);
    await bringOnline(young, 'young', 16);
    assertTrue(!!tokens.founder && !!tokens.adult && !!tokens.young, 'session tokens issued');

    // The request has to exist before the house has a level (the gate at
    // POST /join-request would refuse it otherwise) — exactly the case 2945t
    // is about: the requester was fine when he asked, the house is not his now.
    {
      const timestamp = Date.now();
      const r = await post('/join-request', {
        user_id: young.id, space_id: HOUSE, gruender_id: founder.id, timestamp,
        signature: await sign(young, `join-request|${young.id}|${HOUSE}|${founder.id}|${timestamp}`),
        user_public_key_jwk: young.jwk,
      });
      assertEq(r.status, 200, 'setup: join request of the 16-year-old before the house is anchored');
    }

    // Anchor → the house is registered and stands at {18}.
    {
      const timestamp = Date.now();
      const r = await post(`/spaces/${encodeURIComponent(HOUSE)}/subscription`, {
        gruender_id: founder.id, timestamp, gruender_public_key_jwk: founder.jwk,
        signature: await sign(founder, `space-sub-init|${HOUSE}|${founder.id}|${timestamp}`),
      });
      assertEq(r.status, 200, 'setup: anchor');
      assertEq(JSON.stringify(r.json?.fsk_levels ?? null), '[18]', 'setup: house at {18}');
    }

    // ── I. GET /invite/:code ────────────────────────────────────────────────
    const CODE = 'QR' + 'ABCDEFGHJKLMNPQRSTUVWXYZ23'; // QR form — valid for any house
    {
      const r = await post('/invite', await signInviteCreate(founder, HOUSE, {
        role: 'member', code: CODE, expiresAt: null, singleUse: false, sealed: 'enc:sc1:FEED', joinIdentity: 'displayName',
      }));
      assertEq(r.status, 200, 'setup: invite minted');
    }

    await check('I1 invite lookup without a session → 401 session_required', async () => {
      const r = await getInvite(CODE, null);
      assertEq(r.status, 401, 'status');
      assertEq(JSON.parse(r.text)?.error, 'session_required', 'reason');
    });

    await check('I2 invite lookup with an unknown session token → 401', async () => {
      const r = await getInvite(CODE, 'nicht-ausgestellt');
      assertEq(r.status, 401, 'status');
    });

    await check('I3 invite lookup by the 16-year-old = exactly the answer of an unknown code', async () => {
      const real = await getInvite(CODE, tokens.young);
      const unknown = await getInvite('QR' + 'ZZZZZZZZZZZZZZZZZZZZZZZZZZ', tokens.young);
      assertEq(real.status, 404, 'status (real code)');
      assertEq(unknown.status, 404, 'status (unknown code)');
      assertEq(real.text, unknown.text, 'body identical to the unknown code');
      assertTrue(!real.text.includes(HOUSE) && !real.text.includes('FEED'), 'nothing of the house in the reply');
    });

    await check('I4 counter-check: FSK-18 non-founder loads the invite', async () => {
      const r = await getInvite(CODE, tokens.adult);
      assertEq(r.status, 200, 'status');
      const j = JSON.parse(r.text);
      assertEq(j.spaceId, HOUSE, 'spaceId');
      assertEq(j.sealed, 'enc:sc1:FEED', 'sealed');
    });

    // ── R. POST /join-request/respond + GET /join-requests/mine ─────────────
    async function respond(action, extra = {}) {
      const timestamp = Date.now();
      return post('/join-request/respond', {
        user_id: young.id, space_id: HOUSE, gruender_id: founder.id, action,
        space_name: 'Erwachsenen-Haus', space_description: 'nur ab 18', timestamp,
        signature: await sign(founder, `join-respond|${founder.id}|${young.id}|${HOUSE}|${action}|${timestamp}`),
        gruender_public_key_jwk: founder.jwk, ...extra,
      });
    }

    // 3404o: the founder learns that it did not go through, never the
    // applicant's age — one neutral code, no house level in the answer.
    await check('R1 approval to a requester below the house level → 403 join_not_possible, nothing delivered', async () => {
      const before = inbox.young.length;
      const r = await respond('approve');
      assertEq(r.status, 403, 'status');
      assertEq(JSON.stringify(r.json), '{"error":"join_not_possible"}', 'answer');
      await pause(300);
      const got = inbox.young.slice(before).filter((m) => m.type === 'join_response');
      assertEq(got.length, 0, 'join_response frames at the requester');
    });

    await check('R2 /join-requests/mine does not hand the house to the 16-year-old', async () => {
      const ts = Date.now();
      // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
      const proof = {
        'x-aregoland-signature': await sign(young, `join-requests-mine|${young.id}|${ts}`),
        'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(young.jwk),
      };
      const r = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(young.id)}`, { headers: proof });
      assertEq(r.status, 200, 'status');
      const j = await r.json();
      assertTrue(!(j.space_ids ?? []).includes(HOUSE), 'pending entry for the house filtered out');
      assertTrue(!(j.responses ?? []).some((x) => x.space_id === HOUSE), 'no answer for the house');
    });

    await check('R3 a rejection still goes through, but carries no house content', async () => {
      const before = inbox.young.length;
      const r = await respond('reject', { sealed: 'enc:pw1:SECRET' });
      assertEq(r.status, 200, 'status');
      await pause(300);
      const got = inbox.young.slice(before).filter((m) => m.type === 'join_response');
      assertEq(got.length, 1, 'one join_response');
      assertEq(got[0].action, 'reject', 'action');
      assertTrue(!('space_name' in got[0]) && !('space_description' in got[0]) && !('sealed' in got[0]), 'no name/description/sealed');
    });

    // ── K. POST /space-sender-key-share ─────────────────────────────────────
    async function share(targetId, payload) {
      return post('/space-sender-key-share', { target_user_id: targetId, payload }, { 'x-session-token': tokens.founder });
    }
    const envelope = { sender_device_id: founder.id, space_id: HOUSE, channel_id: 'ch-general', signal_message: { type: 1, body: 'x' } };

    await check('K1 sender-key share without space_id → 400 space_id_required', async () => {
      const { space_id: _drop, ...noSpace } = envelope;
      const r = await share(adult.id, noSpace);
      assertEq(r.status, 400, 'status');
      assertEq(r.json?.error, 'space_id_required', 'reason');
    });

    await check('K2 2945ai: key to a target below the floor arrives', async () => {
      const before = inbox.young.length;
      const r = await share(young.id, envelope);
      assertEq(r.status, 200, 'status');
      await pause(300);
      assertEq(inbox.young.slice(before).filter((m) => m.type === 'space_sender_key_share').length, 1, 'frames at the 16-year-old');
    });

    await check('K3 counter-check: the same key to an adult arrives', async () => {
      const before = inbox.adult.length;
      const r = await share(adult.id, envelope);
      assertEq(r.status, 200, 'status');
      await pause(300);
      assertEq(inbox.adult.slice(before).filter((m) => m.type === 'space_sender_key_share').length, 1, 'frames at the adult');
    });

    // ── S. POST /space-sync-request ─────────────────────────────────────────
    await check('S1 2945ai: sync request by the 16-year-old → 200', async () => {
      const r = await post('/space-sync-request',
        { founder_id: founder.id, requester_id: young.id, space_id: HOUSE },
        { 'x-session-token': tokens.young });
      assertEq(r.status, 200, 'status');
    });

    await check('S2 counter-check: sync request by an adult → 200', async () => {
      const r = await post('/space-sync-request',
        { founder_id: founder.id, requester_id: adult.id, space_id: HOUSE },
        { 'x-session-token': tokens.adult });
      assertEq(r.status, 200, 'status');
    });
  } catch (err) {
    checksFail++;
    console.error('\n' + (err?.stack || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
  } finally {
    for (const ws of Object.values(sockets)) { try { ws.close(); } catch {} }
    child.kill('SIGTERM');
    await new Promise((r) => { if (childExit) r(); else child.once('exit', r); setTimeout(r, 3000); });
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
    console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
    process.exit(checksFail ? 1 : 0);
  }
}

run();
