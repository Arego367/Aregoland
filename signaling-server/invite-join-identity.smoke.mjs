// Smoke 4007ag (ceo) — the house's CURRENT „Beitritts-Angaben" rules every
// open invite code, also one made before the founder changed it.
//
//   J1. A code made with „Anzeigename" answers displayName at the lookup.
//   J2. The founder sets „Nichts" (POST /invite/join-identity) → 200, and the
//       old code — the founder's AND an admin's of the same house — now
//       answers none at the lookup.
//   J3. A code of another house keeps its own setting.
//   J4. Not the founder (an admin of the house, a stranger) → 403, nothing changes.
//   J5. No signature → 401; a signature over another value → 401; an unknown
//       form → 400; nothing changes.
//   J6. 5925: GET /spaces/join-identity/:id — what a stale join dialog reads
//       right before it seals — answers the house's CURRENT setting from its
//       codes, the other house its own, an unknown house null; without a
//       proven session a bare 404. A public house without codes reads its
//       listing.
//   J7. 6007: the fresh read of a LISTED house also hands its founder's public
//       key (the founder is online, so the server holds it in memory) — the
//       joiner from „Häuser entdecken" can then seal name and AL-ID for him.
//       A house known only by its codes hands no key (the code carries it).
//
// Run: node signaling-server/invite-join-identity.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { makeIdentity, online, signInviteCreate } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('invite-join-identity.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }

const founder = await makeIdentity();
const admin = await makeIdentity();
const other = await makeIdentity();
const reader = await makeIdentity();
const HOUSE = gebundeneHausKennung(founder.id, 'join-identity-house');
const OTHER = gebundeneHausKennung(other.id, 'join-identity-other');
const LISTED = gebundeneHausKennung(founder.id, 'join-identity-listed');

let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? '✓' : '✗'} ${label}`); if (!cond) failed++; };

let child = null;
const childOutput = [];
async function sign(ident, data) {
  const sig = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function anchorAs(ident, spaceId) {
  const timestamp = Date.now();
  return post(`/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    gruender_id: ident.id, timestamp, gruender_public_key_jwk: ident.jwk,
    signature: await sign(ident, `space-sub-init|${spaceId}|${ident.id}|${timestamp}`),
  });
}
const mint = async (ident, spaceId, code) => post('/invite', await signInviteCreate(ident, spaceId, {
  role: 'guest', code, expiresAt: null, singleUse: false, sealed: 'enc:sc1:FEED', joinIdentity: 'displayName',
}));
async function setJoin(ident, spaceId, joinIdentity, { signedValue = joinIdentity, signed = true } = {}) {
  const timestamp = Date.now();
  return post('/invite/join-identity', {
    spaceId, joinIdentity, founderId: ident.id, timestamp, founder_public_key_jwk: ident.jwk,
    ...(signed ? { signature: await sign(ident, `invite-join-identity|${spaceId}|${signedValue}|${ident.id}|${timestamp}`) } : {}),
  });
}
let token = null;
async function current(spaceId, tok = token) {
  const r = await fetch(`${BASE}/spaces/join-identity/${encodeURIComponent(spaceId)}`, { headers: tok ? { 'x-session-token': tok } : {} });
  if (r.status !== 200) return `status ${r.status}`;
  return (await r.json().catch(() => ({})))?.joinIdentity;
}
async function list(ident, spaceId, joinIdentity) {
  const timestamp = Date.now();
  return post('/spaces', {
    space_id: spaceId, name: 'Listed', beschreibung: 'Test', sprache: 'de', tags: ['test'], mitgliederzahl: 1,
    gruender_id: ident.id, fsk: 18, join_identity: joinIdentity, timestamp, gruender_public_key_jwk: ident.jwk,
    signature: await sign(ident, `register-space|${spaceId}|${ident.id}|${timestamp}`),
  });
}
async function lookup(code) {
  const r = await fetch(`${BASE}/invite/${encodeURIComponent(code)}`, { headers: token ? { 'x-session-token': token } : {} });
  return (await r.json().catch(() => ({})))?.joinIdentity ?? `status ${r.status}`;
}

const sockets = [];
try {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(Object.fromEntries([founder, admin, other, reader].map((i) => [i.id, 18]))),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(b.toString()));
  child.stderr.on('data', (b) => childOutput.push(b.toString()));
  const deadline = Date.now() + 8000;
  for (;;) {
    try { if ((await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
    if (Date.now() > deadline) throw new Error('server not ready');
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const i of [founder, admin, other]) sockets.push(await online(TEST_PORT, i));
  sockets.push(await online(TEST_PORT, reader, { onAuthOk: (m) => { token = m.session_token ?? null; } }));
  if (!token) throw new Error('no session_token from auth_ok');

  ok((await anchorAs(founder, HOUSE)).status === 200, 'setup: the founder anchors HOUSE');
  ok((await anchorAs(other, OTHER)).status === 200, 'setup: another founder anchors OTHER');
  ok((await mint(founder, HOUSE, 'FDR2C3')).status === 200, 'setup: the founder\'s code');
  ok((await mint(admin, HOUSE, 'ADM4C5')).status === 200, 'setup: an admin\'s code of the same house');
  ok((await mint(other, OTHER, 'OTH6C7')).status === 200, 'setup: a code of another house');

  ok(await lookup('FDR2C3') === 'displayName', 'J1 a code made with „Anzeigename" answers displayName');

  const deny = [
    ['J4 an admin of the house may not set it', await setJoin(admin, HOUSE, 'none'), 403],
    ['J4 a stranger may not set it', await setJoin(reader, HOUSE, 'none'), 403],
    ['J5 no signature', await setJoin(founder, HOUSE, 'none', { signed: false }), 401],
    ['J5 a signature over another value', await setJoin(founder, HOUSE, 'none', { signedValue: 'fullName' }), 401],
    ['J5 an unknown form', await setJoin(founder, HOUSE, 'everything'), 400],
  ];
  for (const [label, r, want] of deny) ok(r.status === want, `${label} → ${want} (${r.status})`);
  ok(await lookup('FDR2C3') === 'displayName' && await lookup('ADM4C5') === 'displayName', 'J4/J5 nothing changed by the refused calls');

  ok(await current(HOUSE) === 'displayName', 'J6 the fresh read answers displayName before the switch');
  ok((await setJoin(founder, HOUSE, 'none')).status === 200, 'J2 the founder sets „Nichts" → 200');
  ok(await current(HOUSE) === 'none', 'J6 the fresh read answers none right after the switch');
  ok(await current(OTHER) === 'displayName', 'J6 another house reads its own setting');
  ok(await current('no-such-house') === null, 'J6 an unknown house reads null');
  ok(await current(HOUSE, null) === 'status 404' && await current(HOUSE, 'not-a-token') === 'status 404', 'J6 without a proven session: bare 404');
  ok(await lookup('FDR2C3') === 'none', 'J2 the founder\'s old code now answers none');
  ok(await lookup('ADM4C5') === 'none', 'J2 the admin\'s old code of the house answers none too');
  ok(await lookup('OTH6C7') === 'displayName', 'J3 another house\'s code keeps its own setting');
  ok((await anchorAs(founder, LISTED)).status === 200 && (await list(founder, LISTED, 'fullName')).status === 200, 'setup: a public house listed with „voller Name"');
  ok(await current(LISTED) === 'fullName', 'J6 a listed house without codes reads its listing');
  ok((await list(founder, LISTED, 'none')).status === 200 && await current(LISTED) === 'none', 'J6 the listing switched to „Nichts" reads none');
  {
    const r = await fetch(`${BASE}/spaces/join-identity/${encodeURIComponent(LISTED)}`, { headers: { 'x-session-token': token } });
    const j = await r.json().catch(() => ({}));
    ok(j.founderId === founder.id && j.founderKey?.x === founder.jwk.x && j.founderKey?.y === founder.jwk.y,
      'J7 a listed house\'s fresh read hands the founder\'s own key');
    ok(Object.keys(j.founderKey ?? {}).sort().join(',') === 'crv,kty,x,y', 'J7 only the four public fields of the key travel');
    const c = await fetch(`${BASE}/spaces/join-identity/${encodeURIComponent(HOUSE)}`, { headers: { 'x-session-token': token } });
    const cj = await c.json().catch(() => ({}));
    ok(!('founderKey' in cj) && !('founderId' in cj), 'J7 a house known only by its codes hands no key');
  }
  ok((await setJoin(founder, HOUSE, 'fullName')).status === 200 && await lookup('FDR2C3') === 'fullName', 'J2 a later choice holds again');
} catch (err) {
  failed++;
  console.error('\n' + (err?.stack || err));
  console.error(childOutput.slice(-20).join(''));
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  try { child?.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}
console.log(failed ? `\n${failed} failed.` : '\nALL PASS');
process.exit(failed ? 1 : 0);
