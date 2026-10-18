// 3400 — reports about a house's public page that reach US, the evidence
// stamps, and our one lever: the age rating (card 0.1.104 „Public pages and
// houses", card 6.73; Aras 3400q).
//
// A house's public page lies on its NODE, not with us. A report from it goes
// to the founder through the node (daemon/public-page.js); only if the person
// ticks „Aregoland" does it come here — for the platform matter we can act on:
// a house open to an age its page is not fit for. We then raise the house's
// age rating (and may take it out of the search); we take nothing off a page,
// we hold none.
//
// ROUTES (server.js hands requests here first, `handle`):
//   POST /public-report            — a report WITHOUT an account (DSA Art. 16):
//                                    one issue „Meldung", a ticket row kind
//                                    'report' (90 days, as every ticket), no AL-ID,
//                                    no IP read. Limits per page and hour, and over all.
//   POST /evidence/stamp           — a copy saved WITHOUT an account: we keep its
//                                    fingerprint and the time, first time wins.
//                                    Nothing else: no name, no content, no IP.
//   POST /evidence/check           — what we hold for a fingerprint: the app's
//                                    confirmation (`report_proofs`: time and
//                                    AL-ID) and/or the stamp. aregoland.eu/echtheit
//                                    and „Jetzt prüfen" ask here.
//   POST /admin/space-fsk-floor    — (admin) raise a house's age rating: our
//                                    floor and our statement of reasons (DSA
//                                    Art. 17). `DELETE …/<space_id>` lifts it.
// The three public routes answer every origin: a node's page lies at the
// house's own address and posts here from there; nothing rides on a cookie.
//
// The FLOOR is read where a house's age rating is decided (`spaceBaseFskLevels`
// in server.js runs every level through `applyFskFloor`) and returned to the
// founder with his signed FSK status (`aregoland_floor`), never with who reported.

import { createSupportIssue, newTicketId } from './support-intake.js';
import { REPORT_ISSUE_TITLE, PUBLIC_REPORT_BODY_MAX_BYTES, PUBLIC_REPORT_LIMITS, REPORT_REASONS, readPublicReport, publicReportIssueBody } from './report-intake.js';

export const FSK_LEVELS = Object.freeze([0, 6, 12, 16, 18]);
const FINGERPRINT = /^[0-9a-f]{64}$/;
const SPACE_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const EVIDENCE_LIMITS = Object.freeze({ global: { max: 6000, windowMs: 60 * 60_000 } });
const STATEMENT_MAX = 2000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '600',
};

export function ensurePageReportTables(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS evidence_stamps (
      fingerprint TEXT PRIMARY KEY,
      stamped_at  INTEGER NOT NULL
    )
  `);
  // One row per house we raised: the floor and the statement of reasons.
  db.run(`
    CREATE TABLE IF NOT EXISTS space_fsk_floor (
      space_id   TEXT PRIMARY KEY,
      level      INTEGER NOT NULL,
      from_level INTEGER NOT NULL,
      set_at     TEXT NOT NULL,
      category   TEXT NOT NULL,
      reason     TEXT NOT NULL,
      by_report  INTEGER NOT NULL DEFAULT 0,
      ticket     TEXT,
      delisted   INTEGER NOT NULL DEFAULT 0
    )
  `);
}

/**
 * The house search leaves out what we took out of it (`delisted`) — kept on our
 * row, so the founder's next registration does not bring it back.
 */
export const DELISTED_SPACES_SQL = 'SELECT space_id FROM space_fsk_floor WHERE delisted = 1';

/** Our floor for a house — null when we never raised it (or lifted it again). */
export function aregolandFskFloor(db, spaceId) {
  try {
    const r = db.exec(`SELECT level, from_level, set_at, category, reason, by_report FROM space_fsk_floor WHERE space_id = ?`, [String(spaceId)]);
    if (!r.length || !r[0].values.length) return null;
    const [level, from, setAt, category, reason, byReport] = r[0].values[0];
    return { level: Number(level), from: Number(from), set_at: setAt, category, reason, by_report: Number(byReport) === 1 };
  } catch {
    return null;
  }
}

/**
 * A house's levels with our floor applied: nothing below it. An empty result
 * would be a house nobody may find — it falls to the strictest, 18.
 */
export function applyFskFloor(db, spaceId, levels) {
  const floor = aregolandFskFloor(db, spaceId);
  if (!floor) return levels;
  const kept = (Array.isArray(levels) ? levels : []).filter((l) => l >= floor.level);
  return kept.length ? kept : [18];
}

/** The founder's own setting may not reach below our floor — the refusal's code, or null. */
export function fskFloorRefusal(db, spaceId, levels) {
  const floor = aregolandFskFloor(db, spaceId);
  if (!floor || !Array.isArray(levels) || !levels.length) return null;
  return Math.min(...levels) < floor.level ? { error: 'fsk_floor', floor: floor.level } : null;
}

/**
 * @param {object} deps
 * @param {*} deps.db                       the server's database (db.js)
 * @param {(req, max) => Promise<string>} deps.readBody
 * @param {(req) => { ok: boolean, status?: number, error?: string }} deps.checkAdminAuth
 * @param {() => object} deps.supportForgejo  `SUPPORT_FORGEJO` (url, repo, token)
 * @param {(n: number) => Buffer} deps.randomBytes
 * @param {(map, key, max, windowMs) => ({ release(): void } | null)} deps.takeRateSlot
 * @param {(spaceId: string) => string | null} [deps.founderOf]  the house's founder device
 * @param {(deviceId: string, frame: object) => void} [deps.tellFounder]  a wake-up to the founder
 * @param {(req) => boolean} [deps.floorTokenOk]  CC's own narrow token for the floor door (3400at)
 * @param {(spaceId: string) => number[]} [deps.currentLevels]  the house's levels now, when `from` is left out
 */
export function createPageReportRoutes(deps) {
  const { db, readBody, checkAdminAuth, supportForgejo, randomBytes, takeRateSlot } = deps;
  const perPage = new Map();
  const reportGlobal = new Map();
  const evidenceGlobal = new Map();

  function reply(res, status, body, extra = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  }

  async function readJson(req, max) {
    try { return JSON.parse(await readBody(req, max)); } catch (e) {
      return e?.code === 'body_too_large' ? { __tooLarge: true } : null;
    }
  }

  function heldFor(fingerprint) {
    let proof = null;
    let stampedAt = null;
    try {
      const p = db.exec(`SELECT al_id, confirmed_at FROM report_proofs WHERE fingerprint = ?`, [fingerprint]);
      if (p.length && p[0].values.length) proof = { al_id: p[0].values[0][0], confirmed_at: Number(p[0].values[0][1]) };
    } catch {}
    try {
      const s = db.exec(`SELECT stamped_at FROM evidence_stamps WHERE fingerprint = ?`, [fingerprint]);
      if (s.length && s[0].values.length) stampedAt = Number(s[0].values[0][0]);
    } catch {}
    return { proof, stamped_at: stampedAt };
  }

  async function publicReport(req, res) {
    const forgejo = supportForgejo();
    if (!forgejo?.token) return reply(res, 503, { error: 'support_not_configured' }, CORS);
    const body = await readJson(req, PUBLIC_REPORT_BODY_MAX_BYTES);
    if (body?.__tooLarge) return reply(res, 413, { error: 'body_too_large' }, CORS);
    const read = readPublicReport(body);
    if (!read.ok) return reply(res, 400, { error: read.error }, CORS);
    const v = read.value;
    // No IP: the limit is the page's (its host) and everyone's together.
    const pageSlot = takeRateSlot(perPage, v.page.host, PUBLIC_REPORT_LIMITS.perPage.max, PUBLIC_REPORT_LIMITS.perPage.windowMs);
    if (!pageSlot) return reply(res, 429, { error: 'rate_limited' }, { ...CORS, 'Retry-After': '3600' });
    const allSlot = takeRateSlot(reportGlobal, 'all', PUBLIC_REPORT_LIMITS.global.max, PUBLIC_REPORT_LIMITS.global.windowMs);
    if (!allSlot) { pageSlot.release(); return reply(res, 429, { error: 'rate_limited' }, { ...CORS, 'Retry-After': '3600' }); }
    const ticket = newTicketId(randomBytes);
    let proofLine = '';
    if (v.fingerprint) {
      const h = heldFor(v.fingerprint);
      const since = h.proof?.confirmed_at ?? h.stamped_at;
      proofLine = since
        ? `Echtheit: Prüfwert ${v.fingerprint.slice(0, 16)}… bestätigt seit ${new Date(since).toISOString().replace('T', ' ').slice(0, 19)} UTC (die Kopie liegt beim Melder)`
        : `Echtheit: Prüfwert ${v.fingerprint.slice(0, 16)}… ohne Bestätigung bei uns`;
    }
    const made = await createSupportIssue({
      ...forgejo, title: REPORT_ISSUE_TITLE, body: publicReportIssueBody(v, { ticket, proofLine }), timeoutMs: 30_000,
    });
    if (!made.ok) {
      pageSlot.release();
      allSlot.release();
      console.warn(`[public-report] issue not created: ${made.error}`);
      return reply(res, 502, { error: made.error }, CORS);
    }
    try {
      db.run(`INSERT INTO support_tickets (ticket, al_id, created_at, issue, kind) VALUES (?, '', ?, ?, 'report')`, [ticket, Date.now(), made.number]);
    } catch (e) {
      console.error(`[public-report] ticket row not stored for issue #${made.number ?? '?'}: ${e?.message || e}`);
    }
    console.log(`[public-report] issue #${made.number ?? '?'} created`);
    return reply(res, 202, { ok: true }, CORS);
  }

  async function evidence(req, res, op) {
    const slot = takeRateSlot(evidenceGlobal, 'all', EVIDENCE_LIMITS.global.max, EVIDENCE_LIMITS.global.windowMs);
    if (!slot) return reply(res, 429, { error: 'rate_limited' }, CORS);
    const body = await readJson(req, 1024);
    const fp = typeof body?.fingerprint === 'string' && FINGERPRINT.test(body.fingerprint) ? body.fingerprint : null;
    if (!fp) return reply(res, 400, { error: 'invalid_fingerprint' }, CORS);
    if (op === 'stamp') {
      // First time wins: a later stamp of the same copy says nothing new.
      try { db.run(`INSERT OR IGNORE INTO evidence_stamps (fingerprint, stamped_at) VALUES (?, ?)`, [fp, Date.now()]); } catch {}
      return reply(res, 200, { stamped_at: heldFor(fp).stamped_at }, CORS);
    }
    return reply(res, 200, heldFor(fp), CORS);
  }

  /**
   * 3400at — who may set or lift the floor: the admin token, or CC with its
   * own narrow token (`FSK_FLOOR_TOKEN`, CC's `state/fsk-floor-token`) when
   * Aras said yes to a page report in CC. That token opens this door only.
   */
  function floorAuth(req) {
    if (deps.floorTokenOk?.(req)) return { ok: true };
    return checkAdminAuth(req);
  }

  async function setFloor(req, res) {
    const auth = floorAuth(req);
    if (!auth.ok) return reply(res, auth.status ?? 403, { error: auth.error ?? 'forbidden' });
    const body = await readJson(req, 8 * 1024);
    const spaceId = typeof body?.space_id === 'string' && SPACE_ID.test(body.space_id) ? body.space_id : '';
    const level = Number(body?.level);
    // 3400at — `from` may be left out: then it is the house's lowest level now
    // (CC does not know it). A house already at or above `level` is not raised.
    const jetzt = spaceId && body?.from === undefined ? deps.currentLevels?.(spaceId) : null;
    const from = Array.isArray(jetzt) && jetzt.length ? Math.min(...jetzt) : Number(body?.from);
    if (spaceId && FSK_LEVELS.includes(level) && FSK_LEVELS.includes(from) && from >= level) {
      return reply(res, 409, { error: 'already_at_level', current: from });
    }
    const category = typeof body?.category === 'string' && Object.hasOwn(REPORT_REASONS, body.category) ? body.category : '';
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, STATEMENT_MAX) : '';
    if (!spaceId || !FSK_LEVELS.includes(level) || level === 0 || !FSK_LEVELS.includes(from) || from >= level || !category || !reason) {
      return reply(res, 400, { error: 'invalid_floor', need: 'space_id, level (6–18), from (< level), category (a report reason), reason (our words)' });
    }
    const setAt = new Date().toISOString();
    db.run(
      `INSERT INTO space_fsk_floor (space_id, level, from_level, set_at, category, reason, by_report, ticket, delisted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(space_id) DO UPDATE SET level = excluded.level, from_level = excluded.from_level, set_at = excluded.set_at,
         category = excluded.category, reason = excluded.reason, by_report = excluded.by_report, ticket = excluded.ticket,
         delisted = excluded.delisted`,
      [spaceId, level, from, setAt, category, reason, body?.by_report === true ? 1 : 0,
        typeof body?.ticket === 'string' ? body.ticket.slice(0, 64) : null, body?.delist === true ? 1 : 0],
    );
    // The founder learns it in his app: his signed FSK status carries the
    // statement; this is only the wake-up for a device that is online.
    const founder = deps.founderOf?.(spaceId);
    if (founder) deps.tellFounder?.(founder, { type: 'space_fsk_floor', space_id: spaceId });
    console.log(`[fsk-floor] house ${spaceId}: FSK ${from} → ${level} (${category})`);
    return reply(res, 200, { ok: true, floor: aregolandFskFloor(db, spaceId) });
  }

  function liftFloor(req, res, spaceId) {
    const auth = floorAuth(req);
    if (!auth.ok) return reply(res, auth.status ?? 403, { error: auth.error ?? 'forbidden' });
    if (!SPACE_ID.test(spaceId)) return reply(res, 400, { error: 'invalid_space_id' });
    db.run(`DELETE FROM space_fsk_floor WHERE space_id = ?`, [spaceId]);
    const founder = deps.founderOf?.(spaceId);
    if (founder) deps.tellFounder?.(founder, { type: 'space_fsk_floor', space_id: spaceId });
    console.log(`[fsk-floor] house ${spaceId}: lifted`);
    return reply(res, 200, { ok: true });
  }

  return {
    /** True when the request was one of these routes (and is answered). */
    async handle(req, res) {
      const path = (req.url ?? '').split('?')[0];
      const open = path === '/public-report' || path === '/evidence/stamp' || path === '/evidence/check';
      if (open && req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
      if (req.method === 'POST' && path === '/public-report') { await publicReport(req, res); return true; }
      if (req.method === 'POST' && path === '/evidence/stamp') { await evidence(req, res, 'stamp'); return true; }
      if (req.method === 'POST' && path === '/evidence/check') { await evidence(req, res, 'check'); return true; }
      if (req.method === 'POST' && path === '/admin/space-fsk-floor') { await setFloor(req, res); return true; }
      const lift = req.method === 'DELETE' && path.match(/^\/admin\/space-fsk-floor\/([^/]+)$/);
      if (lift) { liftFloor(req, res, decodeURIComponent(lift[1])); return true; }
      return false;
    },
  };
}
