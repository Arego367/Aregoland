// The house ban holds for the PERSON, and the banned person is told (3299,
// Aras 3217 Q113).
//
// The house names one profile; the server keeps only that profile's anchor in
// the slim list `space_bans` (house, anchor, since, until, the house's contact
// for objections — no reason, no device, no setter). Every profile under the
// same anchor is then caught where the house is found, and gets the fact, the
// end and the contact — nothing else.
//
// Checked:
//   0. The old list (1208) moves over at start; the old table goes.
//   1. The founder bans profile A until a date, with a contact (v3) → 200; the
//      row holds exactly the six columns, the anchor, no device id.      [core]
//   2. Profile B of the same person (same anchor, never named): the join
//      request → 403 `space_banned` with `banned_until` and
//      `objection_contact`, and no reason, setter, row id or device.     [core]
//   3. B's invite lookup → 403 with the same notice, and a single-use code is
//      NOT claimed by the banned reader.                                  [core]
//   4. B's directory search → the house is listed, marked `ban`; a stranger's
//      search shows no mark.                                              [core]
//   5. Wrong input: an end in the past → 400 `until_invalid`; a contact other
//      than the signed one → 401; the contact is cleaned to one line.
//   6. Banning again replaces end and contact, keeps id and start.
//   7. An expired ban catches nobody (B joins), and banning after the end
//      starts afresh.
//   8. Lifting deletes the row; B joins.
//
// Run: node signaling-server/space-ban-person.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, online, signEudiRegister } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-ban-person-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let ok = 0;
let failed = 0;
async function check(name, fn) {
  try { await fn(); ok++; console.log(`✓ ${name}`); }
  catch (err) { failed++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}

// 0. The old list (1208) is moved over at start: before the server ever ran,
// the database holds `aregoland_space_bans` with three active rows — one with
// its anchor, one whose device has an anchor of today, one with none — and a
// lifted one.
const OLD_ANCHOR = 'b'.repeat(64);
const LINKED_ANCHOR = 'c'.repeat(64);
{
  const raw = new Database(TEST_DB);
  // The schema generation of today, so the start does not reset the file (376m).
  raw.pragma('user_version = 2');
  raw.exec(`CREATE TABLE aregoland_space_bans (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, device_id TEXT NOT NULL,
    eudi_hash TEXT, reason TEXT NOT NULL DEFAULT '', set_by TEXT NOT NULL, set_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active', revoked_at TEXT, revoked_by TEXT)`);
  raw.exec(`CREATE TABLE eudi_identity_link (eudi_hash TEXT NOT NULL, device_id TEXT NOT NULL, is_separated INTEGER NOT NULL DEFAULT 0,
    device_name TEXT DEFAULT NULL, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, attestation TEXT DEFAULT NULL,
    PRIMARY KEY (eudi_hash, device_id))`);
  const t = '2026-09-01T00:00:00.000Z';
  raw.prepare(`INSERT INTO eudi_identity_link (eudi_hash, device_id, created_at, last_seen_at) VALUES (?, 'AL-OLD-LINKED', ?, ?)`).run(LINKED_ANCHOR, t, t);
  const ins = raw.prepare(`INSERT INTO aregoland_space_bans (id, space_id, device_id, eudi_hash, reason, set_by, set_at, status) VALUES (?, 'OLD-HOUSE', ?, ?, 'Grund-XYZ', 'AL-SETTER', ?, ?)`);
  ins.run('old-1', 'AL-OLD-A', OLD_ANCHOR, t, 'active');
  ins.run('old-2', 'AL-OLD-LINKED', null, t, 'active');
  ins.run('old-3', 'AL-OLD-NONE', null, t, 'active');
  ins.run('old-4', 'AL-OLD-B', 'd'.repeat(64), t, 'revoked');
  raw.close();
}

const out = [];
let childExit = null;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => out.push(b.toString()));
child.stderr.on('data', (b) => out.push(b.toString()));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`server ended at start (${childExit.code})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function withDb(fn) {
  const raw = new Database(TEST_DB);
  try { raw.pragma('journal_mode = WAL'); raw.pragma('busy_timeout = 5000'); return fn(raw); }
  finally { raw.close(); }
}
async function sign(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function json(r) { return { status: r.status, data: await r.json().catch(() => ({})) }; }

async function setBan(caller, spaceId, targetId, { until = '', contact = '', signedContact = contact } = {}) {
  const ts = Date.now();
  const signature = await sign(caller.priv, `space-ban-set:v3|${caller.id}|${spaceId}|${targetId}|${until}|${encodeURIComponent(signedContact)}|${ts}`);
  return json(await fetch(`${BASE}/space-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': caller.id },
    body: JSON.stringify({
      space_id: spaceId, device_id: targetId, set_by: caller.id, until, objection_contact: contact,
      timestamp: ts, signature, set_by_public_key_jwk: caller.jwk,
    }),
  }));
}
async function revokeBan(caller, banId) {
  const ts = Date.now();
  const signature = await sign(caller.priv, `space-ban-revoke|${caller.id}|${banId}|${ts}`);
  return json(await fetch(`${BASE}/space-ban/${encodeURIComponent(banId)}/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': caller.id },
    body: JSON.stringify({ revoked_by: caller.id, signature, timestamp: ts, revoked_by_public_key_jwk: caller.jwk }),
  }));
}
async function joinRequest(id, spaceId, founderId) {
  const ts = Date.now();
  const signature = await sign(id.priv, `join-request|${id.id}|${spaceId}|${founderId}|${ts}`);
  return json(await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: id.id, space_id: spaceId, gruender_id: founderId, timestamp: ts, signature, user_public_key_jwk: id.jwk }),
  }));
}
const banRows = (spaceId) => withDb((raw) => raw.prepare(`SELECT * FROM space_bans WHERE space_id = ?`).all(spaceId));

const sockets = [];
const tokens = new Map();
async function goOnline(id) {
  sockets.push(await online(TEST_PORT, id, { fsk: 18, onAuthOk: (m) => { tokens.set(id.id, m.session_token ?? null); } }));
}
function noticeOnly(data, label) {
  eq(data.error, 'space_banned', `${label}: code`);
  for (const k of ['reason', 'set_by', 'id', 'device_id', 'eudi_hash', 'banned_since']) {
    if (k in data) throw new Error(`${label}: field „${k}" in the notice`);
  }
}

try {
  await waitForReady();
  const founder = await makeIdentity();
  const profileA = await makeIdentity();
  const profileB = await makeIdentity();
  const stranger = await makeIdentity();
  const house = gebundeneHausKennung(founder.id, 'ban-person-3299');
  for (const id of [founder, profileA, profileB, stranger]) await goOnline(id);
  const anchor = Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('hex');
  const reg = await fetch(`${BASE}/eudi/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await signEudiRegister(profileA, anchor)),
  });
  if (!reg.ok) throw new Error(`anchor A: ${reg.status}`);
  const now = new Date().toISOString();
  withDb((raw) => {
    raw.prepare(`INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)`).run(house, founder.id, now, now);
    // B: a second profile of the same person — the same anchor, never named to the house.
    raw.prepare(`INSERT INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at) VALUES (?, ?, 1, ?, ?)`).run(anchor, profileB.id, now, now);
    for (const id of [profileA, profileB, stranger]) raw.prepare(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`).run(id.id);
    raw.prepare(
      `INSERT INTO public_spaces (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
       VALUES (?, 'Bann-Haus-3299', '', 'de', '[]', 3, ?, ?, ?, 1, 0)`,
    ).run(house, founder.id, now, now);
    raw.prepare(
      `INSERT INTO invite_registry (short_code, space_id, space_name, role, founder_id, founder_name, created_at, last_heartbeat, expires_at, single_use, sealed, join_identity)
       VALUES ('BANN3299', ?, '', 'member', ?, '', ?, ?, NULL, 1, NULL, 'displayName')`,
    ).run(house, founder.id, now, now);
  });

  await check('0. the old list moved over: anchors kept, reason/device/setter gone, old table dropped', async () => {
    const rows = withDb((raw) => raw.prepare(`SELECT id, eudi_hash, banned_since, banned_until FROM space_bans WHERE space_id = 'OLD-HOUSE' ORDER BY id`).all());
    eq(rows, [
      { id: 'old-1', eudi_hash: OLD_ANCHOR, banned_since: '2026-09-01T00:00:00.000Z', banned_until: null },
      { id: 'old-2', eudi_hash: LINKED_ANCHOR, banned_since: '2026-09-01T00:00:00.000Z', banned_until: null },
    ], 'moved rows');
    const old = withDb((raw) => raw.prepare(`SELECT name FROM sqlite_master WHERE name = 'aregoland_space_bans'`).all());
    eq(old, [], 'old table');
  });

  const until = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  let banId = null;
  let since = null;

  await check('1. ban A until a date with a contact → the slim row [core]', async () => {
    const r = await setBan(founder, house, profileA.id, { until, contact: 'AL-H-KONTAKT' });
    eq(r.status, 200, 'set');
    banId = r.data.ban.id;
    since = r.data.ban.banned_since;
    eq([r.data.ban.banned_until, r.data.ban.objection_contact], [until, 'AL-H-KONTAKT'], 'answer');
    const rows = banRows(house);
    eq(rows.length, 1, 'rows');
    eq(Object.keys(rows[0]), ['id', 'space_id', 'eudi_hash', 'banned_since', 'banned_until', 'objection_contact'], 'columns');
    eq(rows[0].eudi_hash, anchor, 'the anchor');
    if (JSON.stringify(rows[0]).includes(profileA.id)) throw new Error('the named device is stored');
  });

  await check('2. B (never named) at the join request → the notice, nothing else [core]', async () => {
    const r = await joinRequest(profileB, house, founder.id);
    eq(r.status, 403, 'join');
    noticeOnly(r.data, 'join');
    eq([r.data.banned_until, r.data.objection_contact], [until, 'AL-H-KONTAKT'], 'end and contact');
  });

  await check('3. B at the invite lookup → the notice, the single-use code stays unclaimed [core]', async () => {
    const r = await json(await fetch(`${BASE}/invite/BANN3299`, { headers: { 'x-session-token': tokens.get(profileB.id) } }));
    eq(r.status, 403, 'lookup');
    noticeOnly(r.data, 'lookup');
    eq(r.data.banned_until, until, 'end');
    const claimed = withDb((raw) => raw.prepare(`SELECT claimed_by FROM invite_registry WHERE short_code = 'BANN3299'`).get().claimed_by);
    eq(claimed, null, 'claimed_by');
    const s = await json(await fetch(`${BASE}/invite/BANN3299`, { headers: { 'x-session-token': tokens.get(stranger.id) } }));
    eq(s.status, 200, 'a stranger still reads the code');
  });

  await check('4. directory: marked for B, unmarked for a stranger [core]', async () => {
    const b = await json(await fetch(`${BASE}/spaces?q=Bann-Haus-3299`, { headers: { 'x-session-token': tokens.get(profileB.id) } }));
    eq(b.status, 200, 'search B');
    const rowB = b.data.spaces.find((x) => x.space_id === house);
    if (!rowB) throw new Error('house not listed for B');
    eq(rowB.ban, { banned_until: until, objection_contact: 'AL-H-KONTAKT' }, 'mark');
    const s = await json(await fetch(`${BASE}/spaces?q=Bann-Haus-3299`, { headers: { 'x-session-token': tokens.get(stranger.id) } }));
    const rowS = s.data.spaces.find((x) => x.space_id === house);
    if (!rowS || 'ban' in rowS) throw new Error('stranger: house missing or marked');
  });

  await check('5. wrong input: past end 400, changed contact 401, contact on one line', async () => {
    const past = await setBan(founder, house, profileA.id, { until: new Date(Date.now() - 1000).toISOString() });
    eq([past.status, past.data.error], [400, 'until_invalid'], 'past end');
    const forged = await setBan(founder, house, profileA.id, { until, contact: 'other', signedContact: 'AL-H-KONTAKT' });
    eq(forged.status, 401, 'changed contact');
    const lines = await setBan(founder, house, profileA.id, { until, contact: '  Zeile 1\nZeile 2  ' });
    eq(lines.data.ban.objection_contact, 'Zeile 1 Zeile 2', 'cleaned contact');
  });

  await check('6. banning again replaces end and contact, keeps id and start', async () => {
    const r = await setBan(founder, house, profileA.id, { contact: '' });
    eq(r.status, 200, 'set again');
    eq([r.data.ban.id, r.data.ban.banned_since, r.data.ban.banned_until, r.data.ban.objection_contact], [banId, since, null, ''], 'row');
    const j = await joinRequest(profileB, house, founder.id);
    eq([j.status, j.data.banned_until, j.data.objection_contact], [403, null, null], 'open-ended, no contact');
  });

  await check('7. an expired ban catches nobody; banning after the end starts afresh', async () => {
    withDb((raw) => raw.prepare(`UPDATE space_bans SET banned_until = ? WHERE id = ?`).run(new Date(Date.now() - 1000).toISOString(), banId));
    eq((await joinRequest(profileB, house, founder.id)).status, 200, 'join after the end');
    const r = await setBan(founder, house, profileA.id, {});
    eq(r.data.ban.id, banId, 'same row');
    if (!(r.data.ban.banned_since > since)) throw new Error('start not renewed');
  });

  await check('8. lifting deletes the row; B joins', async () => {
    const r = await revokeBan(founder, banId);
    eq(r.status, 200, 'lift');
    eq(banRows(house).length, 0, 'rows');
    eq((await joinRequest(profileB, house, founder.id)).status, 200, 'join');
  });
} catch (err) {
  failed++;
  console.error(`✗ run aborted — ${err?.message || err}`);
  console.error(out.join('').slice(-3000));
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  child.kill('SIGTERM');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${ok} ok, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
