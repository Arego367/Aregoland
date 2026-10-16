// Smoke test 3329au — a child joining its OWN guardian's house by HIS invite
// code needs no separate guardian consent.
//
// Aras (3329ar): „Wir sollten das überall bei Eltern Kind Stellen so machen,
// das Kind hat es sofort, wenn Eltern was machen." Every code belongs to the
// house founder; when that founder IS the child's confirmed guardian, the
// consent (`approve-space-join`) asked him a second time what his own
// invitation already said. Now `POST /join-request` naming such a code counts
// as having come over the guardian path (`joinViaOwnGuardianInvite`); the
// founder's approval of the request stays — the one confirmation left.
//
// WHAT THIS RUN PINS DOWN (guardian G founds two houses: OWNKIDS {0,6} by hand
// approval, OWN18 {18} by his own level; founder F founds HOUSE {18}):
//   C1 child FSK 6 asks OWNKIDS with G's code → 200 (no join_needs_guardian)
//   C2 G approves as founder → 200, the answer reaches the child
//   C3 the same child asks OWNKIDS WITHOUT a code → 403 join_needs_guardian
//   C4 child asks OWN18 (above its level) with G's code → 200: the level the
//      guardian may lift (2945ak) is lifted by his own invite
//   C5 G approves OWN18 → 200 (the row passes the level as a consent row does)
//   C6 child asks F's HOUSE with F's code (F is no guardian) → join_needs_guardian
//   C7 child asks OWNKIDS with a code of ANOTHER house → join_needs_guardian
//   C8 a child WITHOUT a guardian with G's code → join_no_guardian (nobody to let it in)
//   C9 (3329az) G's list of open requests marks his own child's guardian-path
//      request `guardian_path: true` — and carries no raw `via_guardian`
//   C10 F's list (F no guardian) of a request that came over the guardian's
//      consent carries neither `guardian_path` nor `via_guardian` (R4: no age
//      statement about a third party; `SELECT *` sent it since 2945ak)
//
// Run: node signaling-server/space-own-guardian-invite.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  makeChildIdentity, makeIdentity, signChildLink, signGuardianSettingUpdate, signInviteCreate, signApproveSpaceJoin, online,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-own-guardian-invite-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const guardian = await makeIdentity();     // FSK 18 — the child's guardian, founder of OWNKIDS and OWN18
const founder = await makeIdentity();      // FSK 18 — somebody else's house
const kid = await makeChildIdentity();     // FSK 6 by its guardian
const lonely = await makeChildIdentity();  // FSK 0, no guardian
const OWNKIDS = gebundeneHausKennung(guardian.id, 'own-kids');
const OWN18 = gebundeneHausKennung(guardian.id, 'own-18');
const HOUSE = gebundeneHausKennung(founder.id, 'other-18');
const CODE_KIDS = 'QR' + 'GKIDSABCDEFGHJKLMNPQRSTUVW';
const CODE_18 = 'QR' + 'GEEABCDEFGHJKLMNPQRSTUVWXY';
const CODE_F = 'QR' + 'FFFABCDEFGHJKLMNPQRSTUVWXY';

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
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [guardian.id]: 18, [founder.id]: 18 }),
      AREGOLAND_FSK_APPROVALS: JSON.stringify({ [OWNKIDS]: [0, 6] }),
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
async function respond(addressee, userId, spaceId, action) {
  const timestamp = Date.now();
  return post('/join-request/respond', {
    user_id: userId, space_id: spaceId, gruender_id: addressee.id, action, timestamp,
    signature: await sign(addressee, `join-respond|${addressee.id}|${userId}|${spaceId}|${action}|${timestamp}`),
    gruender_public_key_jwk: addressee.jwk,
  });
}
async function ack(ident, spaceId) {
  const ts = Date.now();
  return post('/join-request/ack', {
    user_id: ident.id, space_id: spaceId, timestamp: ts, user_public_key_jwk: ident.jwk,
    signature: await sign(ident, `join-request-ack|${ident.id}|${spaceId}|${ts}`),
  });
}
async function mine(ident) {
  const ts = Date.now();
  const sig = await sign(ident, `join-requests-mine|${ident.id}|${ts}`);
  const proof = { 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(ident.jwk) };
  const r = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(ident.id)}`, { headers: proof });
  return r.json().catch(() => ({}));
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
async function mint(ident, spaceId, code) {
  return post('/invite', await signInviteCreate(ident, spaceId, {
    role: 'member', code, expiresAt: null, singleUse: false, sealed: 'enc:sc1:FEED', joinIdentity: 'displayName',
  }));
}

let sockets = [];
const tokens = {};
async function bringOnline(ident, label) {
  sockets.push(await online(TEST_PORT, ident, { onAuthOk: (m) => { tokens[label] = m.session_token ?? null; } }));
}

try {
  startServer();
  await waitForReady();
  await bringOnline(guardian, 'guardian');
  await bringOnline(founder, 'founder');
  await bringOnline(kid, 'kid');
  await bringOnline(lonely, 'lonely');
  if (!tokens.kid || !tokens.lonely) throw new Error('session tokens missing');

  ok((await post('/child-link', await signChildLink(kid, guardian))).status === 200, 'setup: guardian linked');
  ok((await post('/child-settings/update', await signGuardianSettingUpdate(guardian, kid.id, 'fsk', { fsk_level: 6 }))).status === 200, 'setup: guardian sets FSK 6');
  const k = await anchorAs(guardian, OWNKIDS);
  ok(k.status === 200 && JSON.stringify(k.json?.fsk_levels) === '[0,6]', `setup: G's house OWNKIDS at {0,6} (${JSON.stringify(k.json?.fsk_levels)})`);
  const e = await anchorAs(guardian, OWN18);
  ok(e.status === 200 && JSON.stringify(e.json?.fsk_levels) === '[18]', `setup: G's house OWN18 at {18} (${JSON.stringify(e.json?.fsk_levels)})`);
  ok((await anchorAs(founder, HOUSE)).status === 200, 'setup: F\'s house anchored');
  ok((await mint(guardian, OWNKIDS, CODE_KIDS)).status === 200, 'setup: G\'s code for OWNKIDS');
  ok((await mint(guardian, OWN18, CODE_18)).status === 200, 'setup: G\'s code for OWN18');
  ok((await mint(founder, HOUSE, CODE_F)).status === 200, 'setup: F\'s code for HOUSE');

  {
    const r = await joinRequest(kid, OWNKIDS, guardian, tokens.kid);
    ok(r.status === 403 && r.json?.error === 'join_needs_guardian', `C3 without a code → join_needs_guardian (${r.status} ${r.json?.error})`);
  }
  {
    const r = await joinRequest(kid, OWNKIDS, guardian, tokens.kid, CODE_18);
    ok(r.status === 403 && r.json?.error === 'join_needs_guardian', `C7 with a code of ANOTHER house → join_needs_guardian (${r.status} ${r.json?.error})`);
  }
  {
    const r = await joinRequest(kid, OWNKIDS, guardian, tokens.kid, CODE_KIDS);
    ok(r.status === 200, `C1 with G's own code → 200, no consent needed (${r.status} ${r.json?.error ?? ''})`);
  }
  {
    const r = await respond(guardian, kid.id, OWNKIDS, 'approve');
    ok(r.status === 200, `C2 G approves as founder → 200 (${r.status} ${r.json?.error ?? ''})`);
    const m = await mine(kid);
    ok((m.responses ?? []).some((x) => x.space_id === OWNKIDS && x.action === 'approve'), 'C2 …and the answer reaches the child');
    await ack(kid, OWNKIDS);
  }
  {
    const r = await joinRequest(kid, OWN18, guardian, tokens.kid, CODE_18);
    ok(r.status === 200, `C4 above its level with G's own code → 200, the guardian's lift (${r.status} ${r.json?.error ?? ''})`);
    const a = await respond(guardian, kid.id, OWN18, 'approve');
    ok(a.status === 200, `C5 G approves OWN18 → 200, the row passes the level (${a.status} ${a.json?.error ?? ''})`);
  }
  {
    const r = await joinRequest(kid, HOUSE, founder, tokens.kid, CODE_F);
    ok(r.status === 403 && r.json?.error === 'join_needs_guardian', `C6 F's code, F no guardian → join_needs_guardian (${r.status} ${r.json?.error})`);
  }
  {
    const r = await joinRequest(lonely, OWNKIDS, guardian, tokens.lonely, CODE_KIDS);
    ok(r.status === 403 && r.json?.error === 'join_no_guardian', `C8 a child without a guardian, G's code → join_no_guardian (${r.status} ${r.json?.error})`);
  }
  {
    // C9: a fresh guardian-path request to G's house, then G's own list.
    await ack(kid, OWN18);
    const r = await joinRequest(kid, OWN18, guardian, tokens.kid, CODE_18);
    ok(r.status === 200, `C9 setup: a new request to OWN18 with G's code (${r.status})`);
    const rows = await openRequests(guardian);
    const row = rows.find((x) => x.user_id === kid.id && x.space_id === OWN18 && x.status === 'pending');
    ok(row?.guardian_path === true, `C9 G's list marks his own child's request guardian_path (${JSON.stringify(row && { gp: row.guardian_path })})`);
    ok(row && !('via_guardian' in row), 'C9 …and carries no raw via_guardian');
  }
  {
    // C10: the guardian consents to F's house; F reads his list.
    const c = await post('/child-settings/approve-space-join', await signApproveSpaceJoin(guardian, kid.id, HOUSE, founder.id));
    ok(c.status === 200, `C10 setup: G consents to F's house (${c.status} ${c.json?.error ?? ''})`);
    const rows = await openRequests(founder);
    const row = rows.find((x) => x.user_id === kid.id && x.space_id === HOUSE);
    ok(!!row && !('guardian_path' in row) && !('via_guardian' in row), `C10 F's list: neither guardian_path nor via_guardian (${JSON.stringify(row && Object.keys(row))})`);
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
