// 5530v — THE NODE KEEPS A NOTICE UNTIL ITS PERSON COMES (card 6.73, plan 4724p/x piece 8).
//
// Three small envelopes of a house must arrive even though nobody waits for
// them at that moment: the removal notice (6.98/6.99), the death notice (6.87)
// — both marked `notice` — and what goes marked `report` (a report 2961ax, a
// leave 4015ah, a reader's key ask 4012ce). At our server they reached an open
// inbox line; over the house line they reached nobody when the target had none
// — and the person just removed never gets one again, since the node lets only
// members in (house-line-server.js). So the node keeps such an envelope that
// found no line, and hands it over at the target's next PROVEN login:
//
//   * a member gets notices and reports right after `auth_ok`;
//   * somebody who is no member (any more) gets the notices BEFORE the
//     `not_member` that closes the line, and nothing else — no line, no report.
//
// The envelope is gone here once the peer has read it (the line server's ping
// behind the frames came back), not when it was written into a socket.
//
// The node never opens it: `enc` is sealed to the target device (Olm); who it
// is from and what it says is checked there, against the founder it knows.
//
// WHAT IT KEEPS, in the house tables (house-db.js: memory, kept sealed in the
// house's S3): per envelope the target, the sender, the mark, the sealed text
// and the time — at most HELD_DAYS, HELD_PER_PAIR of a mark per sender and
// target (the newest stay: a sender repeats itself with a fresh envelope), and
// a bound in bytes for one sender and for the house. Over the house's bound
// the oldest goes.

export const HELD_DAYS = 30;
/** The newest of one mark kept per sender and target. */
export const HELD_PER_PAIR = Object.freeze({ notice: 3, report: 8 });
/** Bytes one sender may have waiting; the house's whole bound. */
export const HELD_SENDER_MAX_BYTES = 16 * 1024 * 1024;
export const HELD_MAX_BYTES = 32 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

/** The held envelopes of one house. `db` is the node's house tables (house-db.js `db`). */
export function createHouseHeld({ db, spaceId, now = Date.now, log = () => {} }) {
  db.exec(`CREATE TABLE IF NOT EXISTS node_held_envelopes (
    id     INTEGER PRIMARY KEY,
    target TEXT NOT NULL,
    sender TEXT NOT NULL,
    mark   TEXT NOT NULL,
    enc    TEXT NOT NULL,
    bytes  INTEGER NOT NULL,
    at     INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS node_held_target ON node_held_envelopes (target);
  CREATE INDEX IF NOT EXISTS node_held_sender ON node_held_envelopes (sender)`);
  const put = db.prepare('INSERT INTO node_held_envelopes (target, sender, mark, enc, bytes, at) VALUES (?, ?, ?, ?, ?, ?)');
  const same = db.prepare('SELECT 1 FROM node_held_envelopes WHERE target = ? AND sender = ? AND enc = ? LIMIT 1');
  const pair = db.prepare('SELECT id FROM node_held_envelopes WHERE target = ? AND sender = ? AND mark = ? ORDER BY id DESC LIMIT -1 OFFSET ?');
  const ofTarget = db.prepare('SELECT id, mark, enc FROM node_held_envelopes WHERE target = ? AND at > ? ORDER BY id');
  const bytesOf = db.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM node_held_envelopes WHERE sender = ?');
  const allBytes = db.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM node_held_envelopes');
  const oldest = db.prepare('SELECT id, bytes FROM node_held_envelopes ORDER BY id LIMIT 1');
  const drop = db.prepare('DELETE FROM node_held_envelopes WHERE id = ?');
  const expire = db.prepare('DELETE FROM node_held_envelopes WHERE at <= ?');
  const allNotices = db.prepare("SELECT target, sender, mark, enc, bytes, at FROM node_held_envelopes WHERE mark = 'notice' AND at > ? ORDER BY id");
  const count = db.prepare('SELECT COUNT(*) AS n FROM node_held_envelopes');

  const limit = () => now() - HELD_DAYS * DAY_MS;

  return {
    /** Keeps an envelope no line took. `mark` is `notice` or `report`. True when it waits here now. */
    keep({ target, sender, mark, enc }) {
      const to = idHex(target);
      const from = idHex(sender);
      const perPair = Object.hasOwn(HELD_PER_PAIR, mark) ? HELD_PER_PAIR[mark] : 0;
      if (!to || !from || to === from || !perPair) return false;
      const text = JSON.stringify(enc);
      const bytes = Buffer.byteLength(text);
      return db.transaction(() => {
        expire.run(limit());
        if (same.get(to, from, text)) return true;
        if (bytesOf.get(from).n + bytes > HELD_SENDER_MAX_BYTES) {
          log('[held] Umschlag nicht aufgehoben: Absender hat zu viel wartend');
          return false;
        }
        put.run(to, from, mark, text, bytes, now());
        for (const { id } of pair.all(to, from, mark, perPair)) drop.run(id);
        let total = allBytes.get().n;
        while (total > HELD_MAX_BYTES) {
          const o = oldest.get();
          if (!o) break;
          drop.run(o.id);
          total -= o.bytes;
        }
        return true;
      })();
    },
    /**
     * What waits for `deviceId`, as the frames its line gets (house-sync-line.js
     * writes the same), and `read()` for the moment the peer has read them.
     * Somebody who is no member gets the notices only.
     */
    waiting(deviceId, { member }) {
      const rows = ofTarget.all(idHex(deviceId), limit()).filter((r) => member || r.mark === 'notice');
      return {
        frames: rows.map((r) => `{"type":"space_sync_enc","space_id":${JSON.stringify(spaceId)},"enc":${r.enc},"${r.mark}":true}`),
        read() { db.transaction(() => { for (const r of rows) drop.run(r.id); })(); },
      };
    },
    /** 5530w: every waiting notice as a row, and back in (house-closed.js). */
    notices: () => allNotices.all(limit()),
    load(rows) {
      db.transaction(() => {
        for (const r of rows) if (r?.mark === 'notice' && typeof r.enc === 'string') put.run(r.target, r.sender, r.mark, r.enc, r.bytes, r.at);
      })();
    },
    /** For the diagnosis: how many envelopes wait. */
    size: () => count.get().n,
  };
}
