// 5355 — THE NEST WRITES DOWN HOW IT IS (card 10 10.85, research 5148p §E).
//
// The owner's Nest page has a card „Diagnose": how long the Nest runs and why
// it last started, its line to Aregoland, its mailbox, what it took but cannot
// sort („Fundsachen") and its errors. The Nest keeps this itself, in its own
// nest.db, and hands it only to the owner's devices through the sealed door
// `GET /nest/diag` (byte-server.js). It leaves the owner's device only when the
// owner taps „Diagnose jetzt senden" — never with the app's daily send.
//
// WHAT STANDS HERE: labels and tags from the fixed lists below, counts, sizes
// and times. Never a contact's id, a name, a path or any content — a caller
// names a word from a list, anything else is stored as `other`.
//
// Kept: errors in a ring (at most RING_MAX rows, none older than KEEP_MS);
// refusals as one counter per day and reason (KEEP_MS too); the last start in
// the key store. The guest places keep nothing here (the door is the owner's).

import os from 'node:os';

/** The ring's bounds (5148p §E: 2,000 entries / 14 days). */
export const RING_MAX = 2000;
export const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
/** The same error again within this time is not written a second time. */
export const ERROR_QUIET_MS = 10 * 60 * 1000;
/** A host that runs shorter than this at the Nest's start was rebooted. */
export const HOST_FRESH_S = 10 * 60;
/** How many errors and found items the door hands out. */
export const VIEW_ERRORS_MAX = 20;
export const VIEW_FOUND_MAX = 20;
/** „Abgelehnt, letzte 7 Tage". */
export const REFUSED_DAYS = 7;

/** Why the Nest started: an update of the Nest, the host was rebooted, the service alone. */
export const DIAG_START_REASONS = ['update', 'host', 'service'];
/** The errors, area → codes. */
export const DIAG_ERRORS = {
  update: ['failed'],
  mail: ['unreadable', 'reseal_failed'],
  storage: ['unusable'],
  line: ['refused'],
};
/**
 * Why a found item lies here: a plain row that does not read (5148q), or a
 * row none of the owner's devices took within the mailbox's 60 days (5815,
 * „Absender unbekannt").
 */
export const DIAG_FOUND_WHY = ['unreadable', 'unassigned'];
/** The refusals a sender got (line transfers and the inbox). */
export const DIAG_REFUSALS = ['full', 'size', 'busy', 'hash', 'form', 'id_taken', 'leaving', 'other'];

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** A refusal's raw `why` → a word of {@link DIAG_REFUSALS}. */
export function refusalWord(why) {
  const w = String(why ?? '').trim().toLowerCase().replace(/-/g, '_');
  return DIAG_REFUSALS.includes(w) ? w : 'other';
}

/**
 * Opens the ring in the owner's nest.db. `store` is the key store (get/set),
 * for the last start. Returns `{ started(version), error(area, code), refused(why),
 * watchUpdate(status), read() }`.
 */
export function openNestDiag(db, { store = null, now = () => Date.now(), hostUptimeS = () => os.uptime() } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS nest_diag (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, area TEXT NOT NULL, code TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS nest_diag_refused (
    day TEXT NOT NULL, reason TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, reason)
  )`);

  const prune = () => {
    const t = now();
    db.prepare('DELETE FROM nest_diag WHERE at < ?').run(t - KEEP_MS);
    db.prepare('DELETE FROM nest_diag WHERE seq <= (SELECT MAX(seq) FROM nest_diag) - ?').run(RING_MAX);
    db.prepare('DELETE FROM nest_diag_refused WHERE day < ?').run(dayOf(t - KEEP_MS));
  };

  const readJson = (k) => { try { return JSON.parse(store?.get(k) || 'null'); } catch { return null; } };

  return {
    /** At the Nest's start: why it started (the version it ran before, the host's uptime). */
    started(version) {
      const before = store?.get('diag_version') || null;
      let reason = 'service';
      if (before && version && before !== version) reason = 'update';
      else if (Number(hostUptimeS()) < HOST_FRESH_S) reason = 'host';
      const start = { at: now(), reason };
      store?.set('diag_start', JSON.stringify(start));
      if (version) store?.set('diag_version', String(version));
      prune();
      return start;
    },
    /** An error, by area and code from {@link DIAG_ERRORS}; anything else is not written. */
    error(area, code) {
      if (!DIAG_ERRORS[area]?.includes(code)) return false;
      const t = now();
      const last = db.prepare('SELECT at FROM nest_diag WHERE area = ? AND code = ? ORDER BY seq DESC LIMIT 1').get(area, code);
      if (last && t - last.at < ERROR_QUIET_MS) return false;
      db.prepare('INSERT INTO nest_diag (at, area, code) VALUES (?, ?, ?)').run(t, area, code);
      prune();
      return true;
    },
    /** A refusal a sender got — counted per day and reason. */
    refused(why) {
      db.prepare(`INSERT INTO nest_diag_refused (day, reason, n) VALUES (?, ?, 1)
        ON CONFLICT (day, reason) DO UPDATE SET n = n + 1`).run(dayOf(now()), refusalWord(why));
    },
    /** The root updater's status: a failed update not seen before becomes an error at its time. */
    watchUpdate(status) {
      const failedAt = typeof status?.lastFailedAt === 'string' ? status.lastFailedAt : null;
      if (!failedAt || !status?.lastError) return false;
      if (store?.get('diag_update_failed_seen') === failedAt) return false;
      store?.set('diag_update_failed_seen', failedAt);
      const at = Date.parse(failedAt);
      const t = Number.isFinite(at) ? Math.min(at, now()) : now();
      if (now() - t > KEEP_MS) return false;
      db.prepare('INSERT INTO nest_diag (at, area, code) VALUES (?, ?, ?)').run(t, 'update', 'failed');
      prune();
      return true;
    },
    /** What the door hands out of the ring: the last start, the errors, the refusals of 7 days. */
    read() {
      const t = now();
      const start = readJson('diag_start');
      const errors = db.prepare('SELECT at, area, code FROM nest_diag WHERE at >= ? ORDER BY at DESC, seq DESC LIMIT ?')
        .all(t - KEEP_MS, VIEW_ERRORS_MAX)
        .map((r) => ({ at: r.at, area: r.area, code: r.code }));
      const byReason = {};
      let total = 0;
      for (const r of db.prepare('SELECT reason, SUM(n) AS n FROM nest_diag_refused WHERE day >= ? GROUP BY reason').all(dayOf(t - (REFUSED_DAYS - 1) * DAY_MS))) {
        byReason[r.reason] = r.n;
        total += r.n;
      }
      const top = Object.entries(byReason).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
      return {
        start: start && Number.isFinite(start.at) && DIAG_START_REASONS.includes(start.reason) ? { at: start.at, reason: start.reason } : null,
        errors,
        refused: { total, top, byReason },
      };
    },
  };
}

/**
 * The answer of `GET /nest/diag` — the ring plus what the Nest knows now. Every
 * part is read by the caller and handed in; null where the Nest cannot say.
 *   { ok, v: 1, version, start: { at, reason } | null,
 *     host: { securityPending, reboot } | null,
 *     line: { online, lastOkAt } | null,
 *     mail: { count, waiting, refused: { total, top, byReason } },
 *     found: [{ kind: 'mail', size, at, why: 'unreadable' | 'unassigned' }],
 *     errors: [{ at, area, code }] }
 */
export function diagView({ diag, version = null, host = null, line = null, mailCount = null, waiting = null, found = [] }) {
  const ring = diag.read();
  return {
    ok: true,
    v: 1,
    version,
    start: ring.start,
    host: host ? { securityPending: host.securityPending ?? null, reboot: host.reboot ?? null } : null,
    line: line ? { online: !!line.isOnline?.(), lastOkAt: line.lastOkAt?.() || null } : null,
    mail: { count: mailCount, waiting, refused: ring.refused },
    found: found.slice(0, VIEW_FOUND_MAX).map((f) => ({ kind: 'mail', size: Number(f.size) || 0, at: Number(f.at) || null, why: DIAG_FOUND_WHY.includes(f.why) ? f.why : 'unreadable' })),
    errors: ring.errors,
  };
}
