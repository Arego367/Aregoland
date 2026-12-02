// The guest places' registry and the space split (5669, plan 5593c task 2 of 6).
//
// Kept in the OWNER's nest.db, never in a guest's:
//  - table `places` — one row per guest place: id (its folder under
//    `places/<id>/`), name (what the owner called it), share (bytes kept for
//    it), child (1 = a child's place), state ('invited' until the guest claims
//    it, then 'active'), created (ISO time).
//  - setting `guests_max` — how many guest places this Nest takes; default 3,
//    the owner sets 0..GUESTS_CEILING. The ceiling is a constant of the Nest
//    version (5148p §E), not a setting.
//
// The space: a share is fixed at the invitation — by default the limit
// divided by (guests + 1), the new one counted; the shares together never pass
// the limit; the owner's own room is the limit minus the shares. Each place
// counts only its own nest.db and its own storage (one nestStorage per place,
// index.js), so a guest never writes into another's room.
//
// Removing a place (5675, Aras 5593f): the owner removes an ACTIVE place, or
// lowers guests_max below the places there — then the place is not wiped at
// once but LEAVES: table `place_leaving` (id, until) holds its end, LEAVE_MS
// (30 days) on. Until then it is read-only (the guest fetches everything,
// nothing new is taken, byte-server.js) and its devices get a notice
// (nest-attention.js `leaving:<until>`); at `until` it is wiped and its
// identity unlinks itself at our server (place-claim.js). A leaving place
// keeps its share (its data still lies here) but no longer counts against
// guests_max — only against the ceiling, which is the number of places one
// process runs.
//
// „online" lives in memory only: the time of a place's last signed-in request.
// It is never written to disk — the host's disk keeps no trace of when a guest
// was here.

export const GUESTS_CEILING = 5;
export const GUESTS_DEFAULT = 3;
/** How long a removed place stays read-only before it is wiped (Aras 5593f). */
export const LEAVE_MS = 30 * 24 * 60 * 60 * 1000;
/** A place counts as online this long after its last signed-in request. */
export const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const NAME_MAX = 80;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function openPlaceRegistry({ store, now = () => Date.now() }) {
  const db = store.db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS places (
      id      TEXT PRIMARY KEY,
      name    TEXT NOT NULL,
      share   INTEGER NOT NULL,
      child   INTEGER NOT NULL DEFAULT 0,
      state   TEXT NOT NULL CHECK (state IN ('invited', 'active')),
      created TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS place_leaving (
      id    TEXT PRIMARY KEY,
      until INTEGER NOT NULL
    );
  `);
  /** id → ms of the last signed-in request. Memory only. */
  const seen = new Map();

  // 5675: `leavingUntil` — ms of the wipe while the place leaves, else null.
  const rowOut = (r) => ({
    id: r.id, name: r.name, share: Number(r.share), child: !!r.child, state: r.state, created: r.created,
    leavingUntil: r.until == null ? null : Number(r.until),
  });
  const SELECT = `SELECT p.*, l.until FROM places p LEFT JOIN place_leaving l ON l.id = p.id`;

  function list() {
    return db.prepare(`${SELECT} ORDER BY p.created, p.id`).all().map(rowOut);
  }
  function get(id) {
    const r = db.prepare(`${SELECT} WHERE p.id = ?`).get(String(id));
    return r ? rowOut(r) : null;
  }
  /** The places guests_max counts: all but the leaving ones. */
  const staying = () => list().filter((p) => p.leavingUntil == null);
  function sharesSum(exceptId = null) {
    const r = exceptId == null
      ? db.prepare(`SELECT COALESCE(SUM(share), 0) AS s FROM places`).get()
      : db.prepare(`SELECT COALESCE(SUM(share), 0) AS s FROM places WHERE id <> ?`).get(String(exceptId));
    return Number(r.s) || 0;
  }
  function guestsMax() {
    const raw = store.get('guests_max');
    if (raw == null || raw === '') return GUESTS_DEFAULT;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= GUESTS_CEILING ? n : GUESTS_DEFAULT;
  }

  return {
    list,
    get,
    sharesSum,
    guestsMax,

    /** 0..GUESTS_CEILING, else false. Lowering it below the places there: `overMax` names who goes (5675). */
    setGuestsMax(n) {
      if (!Number.isInteger(n) || n < 0 || n > GUESTS_CEILING) return false;
      store.set('guests_max', String(n));
      return true;
    },

    /** The default share of a new place: limit / (guests + 1), the new one counted. */
    defaultShare(limit) {
      if (!(limit > 0)) return 0;
      return Math.floor(limit / (list().length + 2));
    },

    /** The owner's own room: limit − all shares (never below 0). */
    ownerRoom(limit) {
      if (limit == null) return null;
      return Math.max(0, limit - sharesSum());
    },

    /**
     * A new place (the invitation, 5670). `share` defaults to defaultShare.
     * Result `{ ok, place }` or `{ ok: false, error }`:
     * `full` (guestsMax reached), `no_limit` (no limit to split),
     * `over_limit` (the shares would pass the limit), `bad_request`.
     */
    add({ id, name, child = false, share = null, limit }) {
      if (typeof id !== 'string' || !ID_RE.test(id) || get(id)) return { ok: false, error: 'bad_request' };
      // 5675: a leaving place frees its seat under guests_max, not its process slot.
      if (staying().length >= guestsMax() || list().length >= GUESTS_CEILING) return { ok: false, error: 'full' };
      if (!(limit > 0)) return { ok: false, error: 'no_limit' };
      const s = share == null ? this.defaultShare(limit) : share;
      if (!Number.isSafeInteger(s) || s <= 0) return { ok: false, error: 'bad_request' };
      if (sharesSum() + s > limit) return { ok: false, error: 'over_limit' };
      const nm = String(name ?? '').trim().slice(0, NAME_MAX);
      db.prepare(`INSERT INTO places (id, name, share, child, state, created) VALUES (?, ?, ?, ?, 'invited', ?)`)
        .run(id, nm, s, child ? 1 : 0, new Date(now()).toISOString());
      return { ok: true, place: get(id) };
    },

    /** A new share for one place; the shares together stay ≤ limit. */
    setShare(id, share, limit) {
      if (!get(id)) return { ok: false, error: 'not_found' };
      if (!Number.isSafeInteger(share) || share <= 0) return { ok: false, error: 'bad_request' };
      if (!(limit > 0) || sharesSum(id) + share > limit) return { ok: false, error: 'over_limit' };
      db.prepare(`UPDATE places SET share = ? WHERE id = ?`).run(share, String(id));
      return { ok: true, place: get(id) };
    },

    /** invited → active once the guest claimed it (5670). */
    activate(id) {
      return db.prepare(`UPDATE places SET state = 'active' WHERE id = ? AND state = 'invited'`).run(String(id)).changes === 1;
    },

    remove(id) {
      seen.delete(String(id));
      db.prepare(`DELETE FROM place_leaving WHERE id = ?`).run(String(id));
      return db.prepare(`DELETE FROM places WHERE id = ?`).run(String(id)).changes === 1;
    },

    /**
     * 5675: an active place starts leaving — read-only until `until`, then
     * wiped. Again on a leaving place keeps its first end (no new 30 days).
     * → `{ ok, until }` or `{ ok: false, error }` (`not_found`, `invited` —
     * an invitation is withdrawn instead).
     */
    leave(id) {
      const row = get(id);
      if (!row) return { ok: false, error: 'not_found' };
      if (row.state !== 'active') return { ok: false, error: 'invited' };
      if (row.leavingUntil != null) return { ok: true, until: row.leavingUntil };
      const until = now() + LEAVE_MS;
      db.prepare(`INSERT INTO place_leaving (id, until) VALUES (?, ?)`).run(row.id, until);
      return { ok: true, until };
    },

    /** 5675: ms of the wipe while the place leaves, else null. */
    leavingUntil(id) { return get(id)?.leavingUntil ?? null; },

    /** 5675: the leaving places whose end has come. */
    due() { return list().filter((p) => p.leavingUntil != null && p.leavingUntil <= now()); },

    /**
     * 5675: the places that go when guests_max is below the staying ones —
     * invitations first (nobody's data lies there), then the newest active.
     */
    overMax() {
      const st = staying();
      const extra = st.length - guestsMax();
      if (extra <= 0) return [];
      const newest = (a, b) => (b.created.localeCompare(a.created) || b.id.localeCompare(a.id));
      const invited = st.filter((p) => p.state === 'invited').sort(newest);
      const active = st.filter((p) => p.state === 'active').sort(newest);
      return [...invited, ...active].slice(0, extra);
    },

    /** A signed-in request reached this place (memory only, never on disk). */
    touch(id) { seen.set(String(id), now()); },
    online(id) {
      const t = seen.get(String(id));
      return t != null && now() - t < ONLINE_WINDOW_MS;
    },

    /**
     * What the owner's door shows (5148p §E): name, space, online — nothing of
     * the guest's content. A child's place shows its share only: no used
     * figure, no counts. `usedOf(id)` → bytes or null (place not running).
     */
    ownerView({ usedOf = () => null, limit = null } = {}) {
      const guests = list().map((p) => {
        const space = p.child ? { share: p.share } : { share: p.share, used: usedOf(p.id) };
        // 5675: a leaving place shows its end (`leavingUntil`, ms) and stays in the list until wiped.
        return { id: p.id, name: p.name, child: p.child, state: p.state, leavingUntil: p.leavingUntil, space, online: this.online(p.id) };
      });
      return {
        guestsMax: guestsMax(),
        ceiling: GUESTS_CEILING,
        limit,
        shares: sharesSum(),
        ownRoom: this.ownerRoom(limit),
        guests,
      };
    },
  };
}
