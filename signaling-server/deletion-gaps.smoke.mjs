// Smoke for 3402 — server rows about a person that had no deletion time
// (privacy round 3389, GDPR Art. 5(1)(e), Art. 17).
//
//   G1  card 4.52 — a device a guardian took out of a child's account loses
//       its `user_auth` row but keeps its id; its AL-ID row and ban carry stood
//       forever, because the inactivity clock reads `user_auth`. 180 days after
//       the removal without a sign-in it goes the whole purge (tombstone too).
//       Not swept: one removed 10 days ago, one that signed in again, a ban
//       carry from /identity/unlink (the device keeps its row there).
//   G2  card 2.1.19 — completed take-back orders (`al_id_swap_orders`: the old
//       full AL-ID and the reason) go 90 days after they were done, and at
//       account end — via the registry row's and the anchor's `forced_word`.
//       An open order and someone else's order stay.
//   G3  card 6.4 — the deleted account's id leaves every read list
//       (`space_channel_acl.reader_ids`, `__call__` included); an id that only
//       CONTAINS it stays (the `instr` pre-filter alone would take it).
//   G4  card 6.73 — node rows: `claimed_by` becomes '' (not NULL — NULL is the
//       fail-open legacy state), `revoked_by` NULL; another claimer's node stays.
//   (G5, the proof files and their sweep, went with the platform bucket — 3475.)
//   G6  card 6.73 (3510cl) — `founder_account_carry` (a removed device that
//       still founds a house keeps that house with its account) holds only
//       while the device founds a house: at the deleted account's end its
//       carried houses end like its own (founder-gone) and the row goes; a
//       carried device of a dead account purged for silence takes its row
//       along; the sweep drops a row whose device founds nothing; the row of a
//       living account whose device still founds a house stays.
//
// Setup: server in-process on a test DB (like account-delete-leftovers).
//
// MUTANTS (measured 18.10.2026, each run on its own, all red):
//   M1 removeChildDeviceRow without the left_account_at stamp → child-remove-device L1
//   M2 sweep call taken out of runAutoCleanup1137c ............ G1a
//   M3 90-day DELETE of done orders taken out ................. G2a
//   M4 account-end dropDoneSwapOrdersOf (registry) taken out .. G2c
//   M5 stripDeviceFromReadLists call taken out ................ G3a/G3b
//   M6 list filter by substring instead of equality ........... G3c
//   M7 space_nodes claimed_by UPDATE taken out ................ G4a
//   M8 account-end carry DELETE + endFounderHouses taken out . G6a/G6b
//   M9 maintenance carry sweep taken out ...................... G6d
// The gate replays M5 (tests/mutants/signaling-server/deletion-gaps.smoke.mjs.patch).
//
// Run: node signaling-server/deletion-gaps.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('deletion-gaps-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const now = Date.now();
const D = 24 * 60 * 60 * 1000;
const iso = (msAgo) => new Date(now - msAgo).toISOString();
const NOW_ISO = new Date(now).toISOString();

const TEST_PORT = await smokePort();
process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';

const { runAutoCleanup1137c, runMaintenanceTick } = await import('./server.js');
const { openDb } = await import('./db.js');
{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`http://127.0.0.1:${TEST_PORT}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server not listening — smoke aborted.'); process.exit(1); }
}
const db = openDb(TEST_DB);

let failed = 0;
const expect = (cond, label) => {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
};
const one = (sql, params = []) => db.exec(sql, params)[0]?.values?.[0]?.[0];
const has = (sql, params = []) => (db.exec(sql, params)[0]?.values?.length ?? 0) > 0;

const seedAuth = (id, hbAgo, eudiHash = null) => db.run(
  `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat, eudi_hash) VALUES (?, 18, ?, ?)`,
  [id, iso(hbAgo), eudiHash]);
const seedLink = (hash, id) => db.run(
  `INSERT INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at) VALUES (?, ?, 0, ?, ?)`,
  [hash, id, NOW_ISO, NOW_ISO]);
let seq = 2000000;
const seedAlId = (id, alId, { leftAgo = null, forcedWord = null } = {}) => db.run(
  `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at, left_account_at, forced_word, forced_at, forced_kind)
   VALUES (?, ?, 'person', ?, ?, ?, ?, ?, ?)`,
  [id, alId, seq++, NOW_ISO, leftAgo === null ? null : iso(leftAgo),
    forcedWord, forcedWord ? iso(5 * D) : null, forcedWord ? 'reserved' : null]);
const seedCarry = (id, sinceAgo) => db.run(
  `INSERT INTO device_ban_anchor_carry (device_id, eudi_hash, since) VALUES (?, ?, ?)`,
  [id, 'c'.repeat(64), iso(sinceAgo)]);
const seedOrder = (alId, doneAgo) => db.run(
  `INSERT INTO al_id_swap_orders (al_id, note, created_at, done_at) VALUES (?, 'Namensrecht', ?, ?)`,
  [alId, iso(200 * D), doneAgo === null ? null : iso(doneAgo)]);

// ── G1: devices a guardian removed ──────────────────────────────────────────
const R_OLD = 'AL-DG-R-OLD';     // removed 200 days ago, never back → swept
const R_NEW = 'AL-DG-R-NEW';     // removed 10 days ago → stays
const R_BACK = 'AL-DG-R-BACK';   // removed 200 days ago, signed in again → stays
const C_UNLINK = 'AL-DG-C-UNL';  // ban carry from /identity/unlink, keeps user_auth → stays
const C_ONLY = 'AL-DG-C-ONLY';   // ban carry, no rows at all, 200 days → swept
seedAlId(R_OLD, 'AL-20001', { leftAgo: 200 * D });
seedCarry(R_OLD, 200 * D);
seedAlId(R_NEW, 'AL-20002', { leftAgo: 10 * D });
seedAlId(R_BACK, 'AL-20003', { leftAgo: 200 * D });
seedAuth(R_BACK, 1 * D);
seedAuth(C_UNLINK, 1 * D);
seedCarry(C_UNLINK, 200 * D);
seedCarry(C_ONLY, 200 * D);
// The ban the carries point at still runs — otherwise the tick's own 1162g
// clean-up takes every carry, and G1 would measure that instead.
db.run(
  `INSERT INTO space_bans (id, space_id, eudi_hash, banned_since, banned_until, objection_contact) VALUES ('ban-dg', 'haus_bann', ?, ?, NULL, '')`,
  ['c'.repeat(64), iso(300 * D)]);

// ── The account that is deleted (no EUDI, 200 days silent) and a living one ─
const X = 'AL-DG-X';
const X2 = 'AL-DG-X2';           // contains X as a substring — must stay everywhere
const Y = 'AL-DG-Y';
seedAuth(X, 200 * D);
seedAuth(X2, 1 * D);
seedAuth(Y, 1 * D);
seedAlId(X, 'AL-20010', { forcedWord: 'AL-DGX1' });
// An EUDI group, 400 days silent, whose ANCHOR carries the forced swap.
const EUDI_G = 'e'.repeat(64);
const G1 = 'AL-DG-G1';
seedAuth(G1, 400 * D, EUDI_G);
seedLink(EUDI_G, G1);
db.run(
  `INSERT INTO al_id_account_anchor (eudi_hash, al_id, seq, created_at, forced_word, forced_at, forced_kind)
   VALUES (?, 'AL-20011', ?, ?, 'AL-DGANK', ?, 'reserved')`,
  [EUDI_G, seq++, NOW_ISO, iso(5 * D)]);

// ── G2: take-back orders ────────────────────────────────────────────────────
seedOrder('AL-DGX1', 5 * D);      // X's, done 5 days ago → goes with X
seedOrder('AL-DGANK', 5 * D);     // the anchor's → goes with the account
seedOrder('AL-DGOLD', 100 * D);   // done 100 days ago → goes at the 90 days
seedOrder('AL-DGREC', 10 * D);    // someone else's, done 10 days ago → stays
seedOrder('AL-DGOPEN', null);     // open → stays

// ── G3: read lists ──────────────────────────────────────────────────────────
const H = 'haus_dg';
const seedAcl = (channel, readers) => db.run(
  `INSERT INTO space_channel_acl (space_id, channel_id, reader_ids, version, updated_at) VALUES (?, ?, ?, 7, ?)`,
  [H, channel, JSON.stringify(readers), iso(3 * D)]);
seedAcl('__call__', [X, X2, Y]);
seedAcl('ch1', [X]);
seedAcl('ch2', [X2, Y]);

// ── G4: node rows ───────────────────────────────────────────────────────────
const seedNode = (id, claimedBy, revokedBy) => db.run(
  `INSERT INTO space_nodes (id, space_id, public_key, label, scoped_rooms, status, registered_at, revoked_at, revoked_by, claimed_by)
   VALUES (?, ?, 'pk', '', '[]', ?, ?, ?, ?, ?)`,
  [id, H, revokedBy ? 'revoked' : 'active', NOW_ISO, revokedBy ? NOW_ISO : null, revokedBy, claimedBy]);
seedNode('node-dg-1', X, X);
seedNode('node-dg-2', Y, null);

// ── G6: founder_account_carry ───────────────────────────────────────────────
const seedHouse = (spaceId, founder) => db.run(
  `INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)`,
  [spaceId, founder, NOW_ISO, NOW_ISO]);
const seedFounderCarry = (id, hash) => db.run(
  `INSERT INTO founder_account_carry (device_id, eudi_hash, since) VALUES (?, ?, ?)`, [id, hash, iso(20 * D)]);
const F_ACC = 'AL-DG-F-ACC';     // removed from EUDI_G (deleted below), still founds a house
seedHouse('haus_carry_acc', F_ACC);
seedFounderCarry(F_ACC, EUDI_G);
const EUDI_L = 'l'.repeat(64);   // a living account
const L1 = 'AL-DG-L1';
seedAuth(L1, 1 * D, EUDI_L);
seedLink(EUDI_L, L1);
const F_KEEP = 'AL-DG-F-KEEP';   // removed from the living account, still founds → stays
seedHouse('haus_carry_keep', F_KEEP);
seedFounderCarry(F_KEEP, EUDI_L);
const F_MOVED = 'AL-DG-F-MOVED'; // removed from the living account, founds nothing any more → swept
seedFounderCarry(F_MOVED, EUDI_L);
const F_DEAD = 'AL-DG-F-DEAD';   // carried for an account with no device left, 200 days silent → purged
seedAuth(F_DEAD, 200 * D);
seedHouse('haus_carry_dead', F_DEAD);
seedFounderCarry(F_DEAD, 'd'.repeat(64));

// ── Run ─────────────────────────────────────────────────────────────────────
const res = await runAutoCleanup1137c();
console.log('--- runAutoCleanup1137c ---', res);
runMaintenanceTick();
await new Promise((r) => setTimeout(r, 300));

const tomb = (id) => has(`SELECT 1 FROM deleted_device_ids WHERE device_id = ?`, [id]);
const reg = (id) => has(`SELECT 1 FROM al_id_registry WHERE device_id = ?`, [id]);
const carry = (id) => has(`SELECT 1 FROM device_ban_anchor_carry WHERE device_id = ?`, [id]);
const order = (alId) => has(`SELECT 1 FROM al_id_swap_orders WHERE al_id = ?`, [alId]);
const readers = (ch) => JSON.parse(one(`SELECT reader_ids FROM space_channel_acl WHERE space_id = ? AND channel_id = ?`, [H, ch]));

console.log('\n--- G1: removed devices ---');
expect(!reg(R_OLD) && !carry(R_OLD), 'G1a removed 200 days ago, never back: AL-ID row and ban carry gone');
expect(tomb(R_OLD), 'G1b … through the whole purge: tombstone written (clients drop it on 410)');
expect(reg(R_NEW), 'G1c removed 10 days ago: AL-ID row stays');
expect(reg(R_BACK) && !tomb(R_BACK), 'G1d signed in again: stays, the normal clock runs');
expect(carry(C_UNLINK), 'G1e ban carry of a device that kept its row (/identity/unlink): stays');
expect(!carry(C_ONLY), 'G1f ban carry without any row, 200 days: gone');

console.log('\n--- G2: take-back orders ---');
expect(!order('AL-DGOLD'), 'G2a done 100 days ago: gone (90 days, like the notice)');
expect(order('AL-DGREC'), 'G2b someone else\'s, done 10 days ago: stays');
expect(!order('AL-DGX1'), 'G2c account end: the order behind the device\'s forced swap is gone');
expect(!order('AL-DGANK'), 'G2d account end: the order behind the anchor\'s forced swap is gone');
expect(order('AL-DGOPEN'), 'G2e an open order is about a number, not a person: stays');

console.log('\n--- G3: read lists ---');
expect(!readers('__call__').includes(X), 'G3a the deleted id left the __call__ list');
expect(readers('ch1').length === 0, 'G3b … and the restricted channel list');
expect(readers('__call__').includes(X2) && readers('__call__').includes(Y),
  'G3c an id that only contains it, and the other members, stay');
expect(one(`SELECT version FROM space_channel_acl WHERE space_id = ? AND channel_id = '__call__'`, [H]) === 7,
  'G3d version stays (the founder\'s clock)');
expect(one(`SELECT updated_at FROM space_channel_acl WHERE space_id = ? AND channel_id = 'ch2'`, [H]) === iso(3 * D),
  'G3e a list without the id is not touched');

console.log('\n--- G4: node rows ---');
expect(one(`SELECT claimed_by FROM space_nodes WHERE id = 'node-dg-1'`) === '',
  'G4a claimer becomes \'\' — names nobody, and is not the fail-open NULL');
expect(one(`SELECT revoked_by FROM space_nodes WHERE id = 'node-dg-1'`) === null, 'G4b revoker becomes NULL');
expect(one(`SELECT claimed_by FROM space_nodes WHERE id = 'node-dg-2'`) === Y, 'G4c another claimer\'s node stays');

console.log('\n--- G6: founder_account_carry ---');
const fCarry = (id) => has(`SELECT 1 FROM founder_account_carry WHERE device_id = ?`, [id]);
const houseFounder = (sid) => one(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`, [sid]);
expect(!fCarry(F_ACC), 'G6a account end: the carry of a device removed from it is gone');
expect(houseFounder('haus_carry_acc') !== F_ACC,
  'G6b … and its house ended like the account\'s own (no longer names the removed device, which would be founder again)');
expect(fCarry(F_KEEP) && houseFounder('haus_carry_keep') === F_KEEP, 'G6c a living account, the device still founds a house: stays');
expect(!fCarry(F_MOVED), 'G6d the device founds nothing any more: the sweep drops the row');
expect(!fCarry(F_DEAD) && houseFounder('haus_carry_dead') !== F_DEAD,
  'G6e a carried device of a dead account purged for silence: its house ended, its row gone');

const zweiter = await runAutoCleanup1137c();
expect(zweiter.deleted === 0, 'second run: nothing left to delete (idempotent)');

db.close();
console.log(failed === 0 ? '\nAll smoke asserts green.' : `\n${failed} smoke assert(s) failed.`);
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
process.exit(failed === 0 ? 0 : 1);
