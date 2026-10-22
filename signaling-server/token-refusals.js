// ── Why a session token was refused — counts for 3471d ─────────────────────
//
// Diagnose 20.10. (#75): on resume a phone's calls came back 401 with a token
// the server no longer knew, three times in two hours, on a day the server did
// not restart and with a 12 h TTL. Before any client is changed, the cause has
// to be measured — this module counts every refusal of a `x-session-token` the
// server was SENT, by:
//
//   cause  `expired`  — its 12 h were over (resolve or sweep dropped it)
//          `revoked`  — the device left (`revokeSessionToken`, 2912v)
//          `restart`  — issued by an earlier run of this server and no longer
//                       held. Until 3471k memory alone held the tokens and
//                       every restart lost them all (3471j); since they stand
//                       in `session_tokens`, this count must stay 0
//          `unknown`  — never issued by this server (a dev token on live, a
//                       token older than the record, a forged one)
//          `lost`     — issued by THIS run, never marked gone, and still not
//                       held: a path that drops tokens without saying so
//   kind   `main`     — issued at the line's `auth`
//          `further`  — issued at `auth_identity` (a further identity, 3301)
//          `unseen`   — not on record (cause `unknown`)
//   route  the first one or two path segments, letters and hyphens only (no id
//          can pass the pattern), else `other`
//
// and per day how many tokens were issued per kind (cause `issued`), so the
// refusals have something to stand against.
//
// The record behind it holds the SHA-256 of each issued token, its kind, the
// run that issued it, and when and why it went — never a device id, never the
// token. A hash of 32 random bytes opens nothing. Rows go 2 days after their
// token's expiry; the counts go after COUNT_RETENTION_DAYS.
//
// Answered at `GET /admin/token-refusals` (CC's monitoring token, server.js).

import { createHash } from 'node:crypto';

export const COUNT_RETENTION_DAYS = 14;
const RECORD_GRACE_MS = 2 * 24 * 60 * 60 * 1000;
const ROUTE_SEGMENT = /^[a-z][a-z-]{0,31}$/;

export const TOKEN_REFUSAL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS session_token_record (
    hash        TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    boot        TEXT NOT NULL,
    expires_at  INTEGER NOT NULL,
    gone_cause  TEXT,
    gone_at     INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS token_refusal_counts (
    day    TEXT NOT NULL,
    cause  TEXT NOT NULL,
    kind   TEXT NOT NULL,
    route  TEXT NOT NULL,
    count  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, cause, kind, route)
  )`,
];

export function tokenHash(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

/** `/identity/list?x=1` → `identity/list`; `/whoami/AL-1234` → `whoami`. */
export function refusalRoute(url) {
  const path = String(url ?? '').split('?')[0];
  const parts = path.split('/').filter(Boolean);
  if (!parts.length || !ROUTE_SEGMENT.test(parts[0])) return 'other';
  return parts[1] && ROUTE_SEGMENT.test(parts[1]) ? `${parts[0]}/${parts[1]}` : parts[0];
}

/**
 * The ledger over a sql.js-style db (`run`, `exec`). `boot` names this process
 * run; `now` is the clock. Every call is best-effort: a counting failure never
 * touches the request it counts.
 */
export function createTokenRefusalLedger({ db, boot, now = Date.now }) {
  for (const sql of TOKEN_REFUSAL_SCHEMA) db.run(sql);
  const day = () => new Date(now()).toISOString().slice(0, 10);
  const count = (cause, kind, route) => {
    db.run(`INSERT INTO token_refusal_counts (day, cause, kind, route, count) VALUES (?, ?, ?, ?, 1)
      ON CONFLICT(day, cause, kind, route) DO UPDATE SET count = count + 1`, [day(), cause, kind, route]);
  };
  const markGone = (hash, cause) => {
    db.run(`UPDATE session_token_record SET gone_cause = ?, gone_at = ? WHERE hash = ? AND gone_cause IS NULL`,
      [cause === 'revoked' ? 'revoked' : 'expired', now(), hash]);
  };
  const safe = (fn) => (...args) => { try { return fn(...args); } catch { return undefined; } };

  return {
    /** A token was issued (new, not a reused one). */
    issued: safe((token, kind, expiresAt) => {
      const k = kind === 'further' ? 'further' : 'main';
      db.run(`INSERT INTO session_token_record (hash, kind, boot, expires_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(hash) DO NOTHING`, [tokenHash(token), k, boot, expiresAt]);
      count('issued', k, '-');
    }),
    /** A token left the server for `expired` or `revoked`. */
    gone: safe((token, cause) => markGone(tokenHash(token), cause)),
    /** The same by the token's hash — what `session_tokens` holds (3471k). */
    goneHash: safe((hash, cause) => markGone(hash, cause)),
    /** A request carried a token the server does not hold. Returns the cause counted. */
    refused: safe((token, url) => {
      const row = db.exec(`SELECT kind, boot, gone_cause FROM session_token_record WHERE hash = ?`, [tokenHash(token)])[0]?.values?.[0];
      const cause = !row ? 'unknown' : row[2] ? row[2] : row[1] !== boot ? 'restart' : 'lost';
      count(cause, row ? row[0] : 'unseen', refusalRoute(url));
      return cause;
    }),
    /** Drops record rows past their grace and counts past retention. */
    prune: safe(() => {
      db.run(`DELETE FROM session_token_record WHERE expires_at < ?`, [now() - RECORD_GRACE_MS]);
      const oldest = new Date(now() - (COUNT_RETENTION_DAYS - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      db.run(`DELETE FROM token_refusal_counts WHERE day < ?`, [oldest]);
    }),
    /** The answer: counts per day, newest first. Numbers and fixed words only. */
    answer: () => {
      const rows = db.exec(`SELECT day, cause, kind, route, count FROM token_refusal_counts ORDER BY day DESC, cause, kind, route`)[0]?.values ?? [];
      return { boot, days: COUNT_RETENTION_DAYS, rows: rows.map(([d, cause, kind, route, n]) => ({ day: d, cause, kind, route, count: n })) };
    },
  };
}
