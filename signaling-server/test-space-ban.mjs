// Test helper (3299): put a house ban into a smoke's database the way the
// server keeps it — on the person's anchor (`space_bans`), never on a device.
//
// A smoke that bans someone straight in the database names a DEVICE; the slim
// list holds only the anchor. So the helper takes the device's anchor of
// today, and gives a device without one a link row of its own first — the
// same state `/eudi/register` would leave, without the round trip.
//
//     import { banInDb, liftBanInDb } from './test-space-ban.mjs';
//     banInDb(db, { id: 'ban-1', spaceId: HAUS, deviceId: gebannt.id });
//
// `db` is the smoke's `openDb(TEST_DB)` handle (`run`/`exec`).
import { createHash } from 'node:crypto';

export function anchorOfDevice(db, deviceId) {
  const res = db.exec(`SELECT eudi_hash FROM eudi_identity_link WHERE device_id = ? LIMIT 1`, [deviceId]);
  return res[0]?.values?.[0]?.[0] ?? null;
}

export function banInDb(db, { id, spaceId, deviceId, until = null, contact = '', since = new Date().toISOString() }) {
  let anchor = anchorOfDevice(db, deviceId);
  if (!anchor) {
    anchor = createHash('sha256').update(`smoke-anchor|${deviceId}`).digest('hex');
    const now = new Date().toISOString();
    db.run(
      `INSERT OR IGNORE INTO eudi_identity_link (eudi_hash, device_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)`,
      [anchor, deviceId, now, now],
    );
  }
  db.run(
    `INSERT INTO space_bans (id, space_id, eudi_hash, banned_since, banned_until, objection_contact) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, spaceId, anchor, since, until, contact],
  );
  return anchor;
}

export function liftBanInDb(db, id) {
  db.run(`DELETE FROM space_bans WHERE id = ?`, [id]);
}
