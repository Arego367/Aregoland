// 5686a — THE HOUSE'S POSTING AND CALL BLOCKS ON THE NODE (card 6.73, 6.65).
//
// A founder or a holder of the moderation right blocks a member for a time:
// from posting in the house (`space-post`) or from its calls (`space-call`).
// The block lives in our server's table (`aregoland_soft_blocks`); the server
// refuses a blocked member's posts, its house sync and its call join. Since
// the node's house line carries the same traffic without our server (rooms
// 5642a, sync 5643a, call join 5658a), the node needs the blocks too.
//
// WHERE THEY COME FROM: our server hands a main node for the whole house the
// house's active blocks on the node's line — the whole list at the node's
// login and again after every set or lift (`node_soft_blocks`, server.js
// `sendSoftBlocksToNodes`). A member cannot write that frame: the server's own
// node types never ride a room (NODE_LINE_SERVER_TYPES), and the house line
// hands no member frame to the node's handlers under that type. The list
// replaces what the node held. With our server down the node keeps the last
// list and lets each block run out at its own time; a lift made meanwhile
// reaches it with the next login (a block then holds a little longer, never
// shorter).
//
// WHAT IT KEEPS: per blocked device and scope, until when, and the reason
// sealed for the blocked person (handed back to it as the server does) — in
// the house tables (house-db.js: memory, kept sealed in the house's S3), not
// who set it. A run-out row goes at the next list or look-up.

export const BLOCK_SCOPES = new Set(['space-post', 'space-call']);
/** At most this many blocks a list (the server's NODE_SOFT_BLOCKS_MAX). */
export const MAX_BLOCKS = 5000;
const MAX_ID = 200;
const MAX_SEALED = 4096;

function idHex(id) {
  return String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

/**
 * The blocks of one house. `db` is the node's house tables (house-db.js `db`).
 */
export function createHouseBlocks({ db, spaceId, now = Date.now, log = () => {} }) {
  db.exec(`CREATE TABLE IF NOT EXISTS node_soft_blocks (
    device        TEXT NOT NULL,
    scope         TEXT NOT NULL,
    expires_at    TEXT NOT NULL,
    reason_sealed TEXT,
    PRIMARY KEY (device, scope)
  )`);
  const getOne = db.prepare('SELECT expires_at, reason_sealed FROM node_soft_blocks WHERE device = ? AND scope = ?');
  const dropOne = db.prepare('DELETE FROM node_soft_blocks WHERE device = ? AND scope = ?');
  const dropAll = db.prepare('DELETE FROM node_soft_blocks');
  const put = db.prepare(`INSERT INTO node_soft_blocks (device, scope, expires_at, reason_sealed) VALUES (?, ?, ?, ?)
    ON CONFLICT(device, scope) DO UPDATE SET expires_at = excluded.expires_at, reason_sealed = excluded.reason_sealed
    WHERE excluded.expires_at > node_soft_blocks.expires_at`);
  const count = db.prepare('SELECT COUNT(*) AS n FROM node_soft_blocks');

  /** One block of the server's list, cleaned; null when it says nothing usable. */
  function clean(b, t) {
    if (!b || typeof b !== 'object') return null;
    if (typeof b.device_id !== 'string' || !b.device_id || b.device_id.length > MAX_ID) return null;
    if (!BLOCK_SCOPES.has(b.scope)) return null;
    const until = typeof b.expires_at === 'string' ? Date.parse(b.expires_at) : NaN;
    if (!Number.isFinite(until) || until <= t) return null;
    const sealed = typeof b.reason_sealed === 'string' && b.reason_sealed.length <= MAX_SEALED ? b.reason_sealed : null;
    return { device: idHex(b.device_id), scope: b.scope, expiresAt: new Date(until).toISOString(), sealed };
  }

  return {
    /** The server's `node_soft_blocks` frame: true when it was this house's list and taken. */
    take(msg) {
      if (msg?.type !== 'node_soft_blocks' || msg.space_id !== spaceId || !Array.isArray(msg.blocks)) return false;
      const t = now();
      const rows = msg.blocks.slice(0, MAX_BLOCKS).map((b) => clean(b, t)).filter(Boolean);
      db.transaction(() => {
        dropAll.run();
        for (const r of rows) put.run(r.device, r.scope, r.expiresAt, r.sealed);
      })();
      log(`[haus] Sperren des Hauses übernommen (${rows.length})`);
      return true;
    },
    /**
     * The active block of `deviceId` in `scope`, as the server's
     * `findActiveSoftBlock` hands it, or null.
     */
    find(deviceId, scope) {
      if (!deviceId || !BLOCK_SCOPES.has(scope)) return null;
      const device = idHex(deviceId);
      const row = getOne.get(device, scope);
      if (!row) return null;
      const until = Date.parse(row.expires_at);
      if (!Number.isFinite(until) || until <= now()) { dropOne.run(device, scope); return null; }
      return { scope, scope_target: spaceId, expires_at: row.expires_at, reason: '', reason_sealed: row.reason_sealed ?? null };
    },
    /** For the diagnosis and tests: how many blocks the node holds. */
    size: () => count.get().n,
  };
}
