// Smoke test 2945ak — the way into a higher house leads through the guardian.
//
// Aras (2943af): „Wenn ein Kind in Haus kommt, was FSK 18 ist aber durch sein
// Verwalter, dann so ist das." The child cannot FIND such a house and cannot
// get in by itself; its guardian can bring it in — at every age, also from 12
// on, where the child otherwise decides alone. Only DOWNWARD: a children's
// house does not take an older child, not even over the guardian.
//
// WHAT THIS RUN PINS DOWN (house {18} anchored by an FSK-18 founder, a
// children's house {0,6} by hand approval):
//   A  child FSK 6 with a confirmed guardian
//      A1 invite lookup → 200 with `needsGuardian: true`
//      A2 the same lookup by an FSK-6 account WITHOUT a guardian = the answer
//         of an unknown code (404, same body)
//      A3 own join request → 403 join_needs_guardian
//      A4 guardian consent → 200, the request lies with the founder
//      A5 founder approves → 200 (the guardian's row passes the level)
//      A6 GET /join-requests/mine hands the answer out to the child
//      A7 counter-check: an approval to a request that did NOT come over the
//         guardian (FSK-16 account without guardian, asked before the house
//         had a level) is still refused (403 fsk_zu_niedrig)
//   B  the same child at FSK 12 (self-determined)
//      B1 invite lookup → 200 with `needsGuardian: true`
//      B2 own join request → 403 join_needs_guardian
//      B3 guardian consent to the {18} house → 200 (above its level the
//         guardian is the way in also from 12 on)
//      B4 guardian consent to the {0,6} children's house → 403
//         child_self_verified (upward stays shut)
//      B5 own join request to the children's house → 403 fsk_zu_niedrig
//         (no guardian hint upward)
//      B6 founder approves the 12-year-old → 200
//
// Run: node signaling-server/space-guardian-way-in.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, makeIdentity, signChildLink, signGuardianSettingUpdate,
  signApproveSpaceJoin, signInviteCreate, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-guardian-way-in-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const founder = await makeIdentity();      // FSK 18 — founder of both houses
const guardian = await makeIdentity();     // FSK 18 — the child's guardian
const kid = await makeChildIdentity();     // FSK 6 by its guardian, later 12
const lonely = await makeChildIdentity();  // FSK 0, no guardian
const teen = await makeIdentity();         // FSK 16, no guardian
const HOUSE = gebundeneHausKennung(founder.id, 'way-in-18');
const KIDS = gebundeneHausKennung(founder.id, 'way-in-kids');
const CODE = 'QR' + 'ABCDEFGHJKLMNPQRSTUVWXYZ23';
const UNKNOWN = 'QR' + 'ZZZZZZZZZZZZZZZZZZZZZZZZZZ';
const BASE_FSK = { [founder.id]: 18, [guardian.id]: 18, [teen.id]: 16 };

let failed = 0;
function ok(cond, label) {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed++;
}

let child = null;
let childExit = null;
const childOutput = [];
function startServer(accountFsk) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(accountFsk),
      AREGOLAND_FSK_APPROVALS: JSON.stringify({ [KIDS]: [0, 6] }),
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
async function stopServer() {
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
}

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
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, { headers: { 'x-session-token': token } });
  return { status: r.status, text: await r.text() };
}
async function joinRequest(ident, spaceId, token) {
  const timestamp = Date.now();
  return post('/join-request', {
    user_id: ident.id, user_name: '', space_id: spaceId, gruender_id: founder.id, timestamp,
    signature: await sign(ident, `join-request|${ident.id}|${spaceId}|${founder.id}|${timestamp}`),
    user_public_key_jwk: ident.jwk,
  }, token ? { 'x-session-token': token } : {});
}
async function respond(userId, spaceId, action) {
  const timestamp = Date.now();
  return post('/join-request/respond', {
    user_id: userId, space_id: spaceId, gruender_id: founder.id, action, timestamp,
    signature: await sign(founder, `join-respond|${founder.id}|${userId}|${spaceId}|${action}|${timestamp}`),
    gruender_public_key_jwk: founder.jwk,
  });
}
async function mine(ident) {
  const ts = Date.now();
  const sig = await sign(ident, `join-requests-mine|${ident.id}|${ts}`);
  // 2944 #22: the proof in headers like the app (2955cq), not in the URL.
  const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(ident.jwk) };
  const r = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(ident.id)}`, { headers: proof });
  return r.json().catch(() => ({}));
}
async function anchor(spaceId) {
  const timestamp = Date.now();
  return post(`/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    gruender_id: founder.id, timestamp, gruender_public_key_jwk: founder.jwk,
    signature: await sign(founder, `space-sub-init|${spaceId}|${founder.id}|${timestamp}`),
  });
}

let sockets = [];
const tokens = {};
async function bringOnline(ident, label) {
  sockets.push(await online(TEST_PORT, ident, { onAuthOk: (m) => { tokens[label] = m.session_token ?? null; } }));
}

try {
  startServer(BASE_FSK);
  await waitForReady();
  await bringOnline(founder, 'founder');
  await bringOnline(guardian, 'guardian');
  await bringOnline(kid, 'kid');
  await bringOnline(lonely, 'lonely');
  await bringOnline(teen, 'teen');
  if (!tokens.kid || !tokens.lonely) throw new Error('session tokens missing');

  // The 16-year-old asks BEFORE the house has a level — its row exists
  // without the guardian (A7).
  const teenBefore = await joinRequest(teen, HOUSE, tokens.teen);

  ok((await post('/child-link', await signChildLink(kid, guardian))).status === 200, 'setup: guardian linked');
  ok((await post('/child-settings/update',
    await signGuardianSettingUpdate(guardian, kid.id, 'fsk', { fsk_level: 6 }))).status === 200, 'setup: guardian sets FSK 6');

  const a1 = await anchor(HOUSE);
  ok(a1.status === 200 && JSON.stringify(a1.json?.fsk_levels) === '[18]', 'setup: house anchored at {18}');
  const a2 = await anchor(KIDS);
  ok(a2.status === 200 && JSON.stringify(a2.json?.fsk_levels) === '[0,6]', `setup: children's house at {0,6} (${JSON.stringify(a2.json?.fsk_levels)})`);
  ok((await post('/invite', await signInviteCreate(founder, HOUSE, {
    role: 'member', code: CODE, expiresAt: null, singleUse: false, sealed: 'enc:sc1:FEED', joinIdentity: 'displayName',
  }))).status === 200, 'setup: invite minted');

  // ── A ─────────────────────────────────────────────────────────────────────
  {
    const r = await getInvite(CODE, tokens.kid);
    const j = r.status === 200 ? JSON.parse(r.text) : {};
    ok(r.status === 200 && j.needsGuardian === true && j.spaceId === HOUSE, `A1 invite lookup by the guarded child → 200 needsGuardian (${r.status})`);
  }
  {
    const real = await getInvite(CODE, tokens.lonely);
    const unknown = await getInvite(UNKNOWN, tokens.lonely);
    ok(real.status === 404 && real.text === unknown.text, `A2 without a guardian: the answer of an unknown code (${real.status})`);
  }
  {
    const r = await joinRequest(kid, HOUSE, tokens.kid);
    ok(r.status === 403 && r.json?.error === 'join_needs_guardian', `A3 own request → join_needs_guardian (${r.status} ${r.json?.error})`);
  }
  {
    const r = await post('/child-settings/approve-space-join', await signApproveSpaceJoin(guardian, kid.id, HOUSE, founder.id, 'enc:pw1:KID'));
    ok(r.status === 200, `A4 guardian consent to the {18} house → 200 (${r.status} ${r.json?.error ?? ''})`);
  }
  {
    const r = await respond(kid.id, HOUSE, 'approve');
    ok(r.status === 200, `A5 founder approves the guarded child → 200 (${r.status} ${r.json?.error ?? ''})`);
  }
  {
    const m = await mine(kid);
    ok((m.responses ?? []).some((x) => x.space_id === HOUSE && x.action === 'approve'), 'A6 the answer is handed out to the child');
  }
  {
    ok(teenBefore.status === 200, `A7 setup: the request without guardian was made before the level (${teenBefore.status})`);
    const r = await respond(teen.id, HOUSE, 'approve');
    // 3404o: one neutral code for the founder — no age in the answer.
    ok(r.status === 403 && r.json?.error === 'join_not_possible', `A7 approval of a non-guardian row stays refused (${r.status} ${r.json?.error})`);
  }

  // ── B: the same child at 12 ───────────────────────────────────────────────
  for (const ws of sockets) { try { ws.close(); } catch {} }
  sockets = [];
  await stopServer();
  startServer({ ...BASE_FSK, [kid.id]: 12 });
  await waitForReady();
  await bringOnline(founder, 'founder');
  await bringOnline(guardian, 'guardian');
  await bringOnline(kid, 'kid');

  // A fresh request row for B (the answered one from A is acknowledged away).
  {
    const ts = Date.now();
    await post('/join-request/ack', {
      user_id: kid.id, space_id: HOUSE, timestamp: ts, user_public_key_jwk: kid.jwk,
      signature: await sign(kid, `join-request-ack|${kid.id}|${HOUSE}|${ts}`),
    });
  }
  {
    const r = await getInvite(CODE, tokens.kid);
    const j = r.status === 200 ? JSON.parse(r.text) : {};
    ok(r.status === 200 && j.needsGuardian === true, `B1 at 12: invite lookup → 200 needsGuardian (${r.status})`);
  }
  {
    const r = await joinRequest(kid, HOUSE, tokens.kid);
    ok(r.status === 403 && r.json?.error === 'join_needs_guardian', `B2 at 12: own request → join_needs_guardian (${r.status} ${r.json?.error})`);
  }
  {
    const r = await post('/child-settings/approve-space-join', await signApproveSpaceJoin(guardian, kid.id, HOUSE, founder.id));
    ok(r.status === 200, `B3 at 12: guardian consent to the {18} house → 200 (${r.status} ${r.json?.error ?? ''})`);
  }
  {
    const r = await post('/child-settings/approve-space-join', await signApproveSpaceJoin(guardian, kid.id, KIDS, founder.id));
    ok(r.status === 403 && r.json?.error === 'child_self_verified', `B4 at 12: guardian consent to the {0,6} house → 403 child_self_verified (${r.status} ${r.json?.error})`);
  }
  {
    const r = await joinRequest(kid, KIDS, tokens.kid);
    ok(r.status === 403 && r.json?.error === 'fsk_zu_niedrig', `B5 at 12: own request to the {0,6} house → fsk_zu_niedrig (${r.status} ${r.json?.error})`);
  }
  {
    const r = await respond(kid.id, HOUSE, 'approve');
    ok(r.status === 200, `B6 founder approves the 12-year-old → 200 (${r.status} ${r.json?.error ?? ''})`);
  }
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
