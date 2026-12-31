// 5530x — WHO THE HOUSE HAS BANNED, ON THE NODE (card 6.71, 6.73, plan 4724p/x piece 8).
//
// A ban does not take a person out of the house's roster: the member row
// stays, and every bar stood at our server alone (`findActiveSpaceBan`). The
// node asks the roster who is a member (house-line-server.js `isHouseDevice`),
// so it let a banned person's line in and handed them the house. Now it asks
// here too: a banned device is no device of the house — no line, no frame, no
// wake, no key. One thing still reaches them, as at the server (2961an): a
// removal or death notice, handed over at a proven login before the refusal.
//
// WHERE THEY COME FROM: our server keeps a ban under the person's anchor (the
// EUDI hash), so it catches every profile and device of theirs. The node never
// sees an anchor. The server hands a main node for the whole house a
// FINGERPRINT of every device a live ban of this house catches — the whole
// list at the node's login, after every ban or lift, and when a device joins or
// leaves a banned anchor (`node_house_bans`, server.js `sendHouseBansToNodes`).
// The fingerprint is `sha256('house-ban|<house>|<device hex>')`: the node
// finds a device it already knows, and learns nothing about a banned person's
// other profiles outside this house. The list replaces what the node held.
// With our server down the last list stands, each entry until its own end.
//
// WHAT IT KEEPS: per fingerprint until when (or no end), in the house tables
// (house-db.js: memory, kept sealed in the house's S3) — so a restarted node
// knows them before its door opens.

import { createHash } from 'node:crypto';

/** At most this many fingerprints a list (the server's NODE_HOUSE_BANS_MAX). */
export const MAX_BANS = 20_000;

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

/** The fingerprint our server names a banned device by (server.js `houseBanPrint`). */
export function houseBanPrint(spaceId, deviceId) {
  return createHash('sha256').update(`house-ban|${spaceId}|${idHex(deviceId)}`).digest('hex');
}

/** The bans of one house. `db` is the node's house tables (house-db.js `db`). */
export function createHouseBans({ db, spaceId, now = Date.now, log = () => {}, onTaken = () => {} }) {
  db.exec(`CREATE TABLE IF NOT EXISTS node_house_bans (
    print TEXT PRIMARY KEY,
    until TEXT
  )`);
  const getOne = db.prepare('SELECT until FROM node_house_bans WHERE print = ?');
  const dropAll = db.prepare('DELETE FROM node_house_bans');
  const put = db.prepare('INSERT OR REPLACE INTO node_house_bans (print, until) VALUES (?, ?)');
  const count = db.prepare('SELECT COUNT(*) AS n FROM node_house_bans');

  return {
    /** The server's `node_house_bans` frame: true when it was this house's list and taken. */
    take(msg) {
      if (msg?.type !== 'node_house_bans' || msg.space_id !== spaceId || !Array.isArray(msg.bans)) return false;
      const rows = msg.bans.slice(0, MAX_BANS).filter((b) => typeof b?.print === 'string' && /^[0-9a-f]{64}$/.test(b.print));
      db.transaction(() => {
        dropAll.run();
        // An end that cannot be read bans without an end: the server named the device as banned.
        for (const b of rows) put.run(b.print, typeof b.until === 'string' && Number.isFinite(Date.parse(b.until)) ? b.until : null);
      })();
      log(`[haus] Banne des Hauses übernommen (${rows.length})`);
      onTaken();
      return true;
    },
    /** Does a live ban of this house catch `deviceId`? */
    has(deviceId) {
      if (!deviceId) return false;
      const row = getOne.get(houseBanPrint(spaceId, deviceId));
      return !!row && (row.until === null || Date.parse(row.until) > now());
    },
    /** 5530ip: when that ban ends (ISO), or null for one without an end. */
    until(deviceId) {
      return (deviceId && getOne.get(houseBanPrint(spaceId, deviceId))?.until) || null;
    },
    /** For the diagnosis: how many devices the list names. */
    size: () => count.get().n,
  };
}
