/**
 * Minimal RRULE parser/expander (RFC 5545 subset).
 *
 * Supports FREQ=DAILY|WEEKLY|MONTHLY|YEARLY with INTERVAL, COUNT, UNTIL, WKST,
 * BYDAY (plain "MO" or with an ordinal "2TH"/"-1FR" for MONTHLY/YEARLY),
 * BYMONTHDAY (also negative: -1 = last day), BYMONTH and BYSETPOS.
 * Not supported (ignored when expanding, and the rule then counts as not
 * editable in the form, see {@link isRRuleEditableInForm}): BYYEARDAY,
 * BYWEEKNO and the sub-daily parts (BYHOUR/BYMINUTE/BYSECOND) — the calendar
 * works in whole days.
 *
 * Exception dates (EXDATE) are handled externally via CalendarEvent.exdates.
 *
 * All day arithmetic runs on whole day numbers (UTC epoch days), never on
 * local Date objects: no daylight-saving hour can shift a day, and years
 * 0..99 stay years 0..99 (`new Date(y, …)` would map them to 19xx).
 */

import type { RecurrenceFreq } from "@/app/types";

/** Wahl-Scope beim Bearbeiten/Löschen einer Instanz eines wiederkehrenden Termins. */
export type RecurrenceScope = 'one' | 'future' | 'all';

export interface ParsedRRule {
  freq: RecurrenceFreq;
  interval: number;
  count?: number;
  until?: string; // YYYY-MM-DD
  byday?: string[]; // e.g. ["MO","WE","FR"] or ["2TH","-1FR"]
  /** Months 1..12. */
  bymonth?: number[];
  /** Days of the month 1..31 or -31..-1 (-1 = last day). */
  bymonthday?: number[];
  /** Positions inside the set of one period, 1-based, negative from the end. */
  bysetpos?: number[];
  /** Week start as JS weekday (0=Sun..6=Sat). Default Monday (1). */
  wkst?: number;
  /** Rule parts present but not understood by this expander (upper case keys). */
  unsupported?: string[];
}

const KNOWN_PARTS = new Set([
  "FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTH", "BYMONTHDAY", "BYSETPOS", "WKST",
]);

function parseIntList(val: string, lo: number, hi: number, allowNegative: boolean): number[] | undefined {
  const out: number[] = [];
  for (const piece of val.split(",")) {
    const t = piece.trim();
    if (!/^[+-]?\d+$/.test(t)) continue;
    const n = parseInt(t, 10);
    const abs = Math.abs(n);
    if (n === 0 || abs < lo || abs > hi) continue;
    if (n < 0 && !allowNegative) continue;
    out.push(n);
  }
  return out.length > 0 ? Array.from(new Set(out)) : undefined;
}

/** Split an RRULE into its parts, order kept. A leading "RRULE:" is accepted. */
function rawParts(rrule: string): Array<[string, string]> {
  const body = rrule.trim().replace(/^RRULE:/i, "");
  const out: Array<[string, string]> = [];
  for (const segment of body.split(";")) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    const key = segment.slice(0, eq).trim().toUpperCase();
    const val = segment.slice(eq + 1).trim();
    if (key && val) out.push([key, val]);
  }
  return out;
}

function joinParts(parts: Array<[string, string]>): string {
  return parts.map(([k, v]) => `${k}=${v}`).join(";");
}

/** Parse an RRULE string like "FREQ=WEEKLY;INTERVAL=2;COUNT=10" */
export function parseRRule(rrule: string): ParsedRRule | null {
  if (!rrule) return null;
  const parts: Record<string, string> = {};
  for (const [k, v] of rawParts(rrule)) parts[k] = v;
  const freq = parts["FREQ"]?.toUpperCase() as RecurrenceFreq | undefined;
  if (!freq || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;

  const interval = parts["INTERVAL"] ? parseInt(parts["INTERVAL"], 10) : 1;
  const count = parts["COUNT"] ? parseInt(parts["COUNT"], 10) : undefined;
  const out: ParsedRRule = {
    freq,
    interval: Number.isFinite(interval) && interval >= 1 ? interval : 1,
  };
  if (count !== undefined && Number.isFinite(count) && count >= 1) out.count = count;
  if (parts["UNTIL"]) {
    const until = normalizeUntilDate(parts["UNTIL"]);
    if (dayOf(until) !== null) out.until = until;
  }
  if (parts["BYDAY"]) {
    const codes = parts["BYDAY"].split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (codes.length > 0) out.byday = codes;
  }
  if (parts["BYMONTH"]) out.bymonth = parseIntList(parts["BYMONTH"], 1, 12, false);
  if (parts["BYMONTHDAY"]) out.bymonthday = parseIntList(parts["BYMONTHDAY"], 1, 31, true);
  if (parts["BYSETPOS"]) out.bysetpos = parseIntList(parts["BYSETPOS"], 1, 366, true);
  if (parts["WKST"]) {
    const w = BYDAY_TO_JS_DOW[parts["WKST"].toUpperCase()];
    if (w !== undefined) out.wkst = w;
  }
  for (const key of ["BYMONTH", "BYMONTHDAY", "BYSETPOS"] as const) {
    const field = key.toLowerCase() as "bymonth" | "bymonthday" | "bysetpos";
    if (field in out && out[field] === undefined) delete out[field];
  }
  const unsupported = Object.keys(parts).filter((k) => !KNOWN_PARTS.has(k));
  if (unsupported.length > 0) out.unsupported = unsupported;
  return out;
}

/** Build an RRULE string from components */
export function buildRRule(opts: {
  freq: RecurrenceFreq;
  interval?: number;
  count?: number;
  until?: string;
  byday?: string[];
}): string {
  let rule = `FREQ=${opts.freq}`;
  if (opts.interval && opts.interval > 1) rule += `;INTERVAL=${opts.interval}`;
  if (opts.count) rule += `;COUNT=${opts.count}`;
  if (opts.until) rule += `;UNTIL=${opts.until.replace(/-/g, "")}`;
  if (opts.byday && opts.byday.length > 0) rule += `;BYDAY=${opts.byday.join(",")}`;
  return rule;
}

/**
 * Can the event form (FREQ / interval / weekdays for weekly / end after N or
 * on a date) show this rule completely, so that saving the form gives back the
 * same rule? False for everything the form cannot express — "last weekday of
 * the month" (BYSETPOS), "every 15th" (BYMONTHDAY), "2nd Thursday" (ordinal
 * BYDAY), BYDAY on a daily rule, BYMONTH, a week start other than Monday, or
 * parts the expander does not know. The form must then keep the rule as it is
 * (show it read-only) instead of rebuilding it from its fields, or saving would
 * silently change the series. An unparseable rule is not editable either.
 */
export function isRRuleEditableInForm(rrule: string | undefined): boolean {
  if (!rrule) return true; // no rule — nothing to lose
  const parsed = parseRRule(rrule);
  if (!parsed) return false;
  const parts = rawParts(rrule);
  for (const [key, val] of parts) {
    if (key === "WKST") {
      if (val.toUpperCase() !== "MO") return false;
      continue;
    }
    if (!["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY"].includes(key)) return false;
  }
  if (parsed.count !== undefined && parsed.until !== undefined) return false;
  if (parsed.byday) {
    if (parsed.freq !== "WEEKLY") return false;
    if (!parsed.byday.every((c) => c in BYDAY_TO_JS_DOW)) return false;
  }
  return true;
}

/**
 * Trim a recurring series so it ends strictly before `instanceDate`.
 *
 * Every other rule part (BYDAY, BYMONTHDAY, BYSETPOS, …) is kept as written.
 *
 * With `startDate` (the series start, `CalendarEvent.date` — always pass it):
 *  - returns "" when no occurrence is left before the cut (cut at or before
 *    the first occurrence): the caller must then REMOVE the series instead of
 *    storing an invisible rule that still syncs;
 *  - a COUNT series keeps COUNT, set to the number of occurrences before the
 *    cut (EXDATE-d ones included, as RFC 5545 counts them) — so a series that
 *    would have ended by COUNT before the cut keeps ending there;
 *  - an UNTIL series gets the earlier of its own UNTIL and the day before.
 *
 * Without `startDate` (legacy call) the rule gets UNTIL = day before and COUNT
 * is dropped, as before.
 */
export function truncateRRuleBefore(rrule: string, instanceDate: string, startDate?: string): string {
  const parsed = parseRRule(rrule);
  if (!parsed) return rrule;
  const cut = dayOf(instanceDate);
  if (cut === null) return rrule;
  const dayBefore = fmtDay(cut - 1);
  const parts = rawParts(rrule).filter(([k]) => k !== "COUNT" && k !== "UNTIL");

  if (startDate !== undefined) {
    const start = dayOf(startDate);
    if (start === null || cut <= start) return "";
    const before = expandRecurrence(startDate, rrule, startDate, dayBefore);
    if (before.length === 0) return "";
    if (parsed.count !== undefined) {
      parts.push(["COUNT", String(before.length)]);
      return joinParts(parts);
    }
  }
  const until = parsed.until && parsed.until < dayBefore ? parsed.until : dayBefore;
  parts.push(["UNTIL", until.replace(/-/g, "")]);
  return joinParts(parts);
}

function normalizeUntilDate(val: string): string {
  // Accept both YYYYMMDD and YYYY-MM-DD
  const cleaned = val.replace(/T.*$/i, "").replace(/-/g, "");
  if (cleaned.length === 8) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`;
  }
  return val;
}

// ── Day numbers ──────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

/** Epoch day of a calendar date (month 0-based; overflow normalises). */
function dayNum(y: number, m0: number, d: number): number {
  const t = new Date(0);
  t.setUTCFullYear(y, m0, d); // setUTCFullYear keeps years 0..99 as they are
  return Math.round(t.getTime() / DAY_MS);
}

function ymdOf(n: number): { y: number; m0: number; d: number } {
  const t = new Date(n * DAY_MS);
  return { y: t.getUTCFullYear(), m0: t.getUTCMonth(), d: t.getUTCDate() };
}

/** JS weekday (0=Sun..6=Sat) of an epoch day — 1970-01-01 was a Thursday. */
function dowOf(n: number): number {
  return (((n + 4) % 7) + 7) % 7;
}

function daysInMonth(y: number, m0: number): number {
  return dayNum(y, m0 + 1, 1) - dayNum(y, m0, 1);
}

/** "YYYY-MM-DD" → epoch day; null for anything that is not a real date. */
function dayOf(s: string): number | null {
  const m = /^(\d{1,6})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo - 1)) return null;
  return dayNum(y, mo - 1, d);
}

function fmtDay(n: number): string {
  const { y, m0, d } = ymdOf(n);
  return `${String(y).padStart(4, "0")}-${String(m0 + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const BYDAY_TO_JS_DOW: Record<string, number> = {
  SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6,
};

/** A parsed BYDAY entry: weekday plus optional ordinal ("2TH" → {dow:4, ordinal:2}). */
interface BydayEntry {
  dow: number; // 0=Sun..6=Sat
  ordinal?: number; // 1=first, 2=second, …, -1=last; undefined = every such weekday
}

/** Parse a single BYDAY code ("MO", "2TH", "-1FR") into weekday + ordinal. */
function parseBydayEntry(code: string): BydayEntry | null {
  const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(code.trim().toUpperCase());
  if (!m) return null;
  const dow = BYDAY_TO_JS_DOW[m[2]];
  const ordinal = m[1] ? parseInt(m[1], 10) : undefined;
  if (ordinal !== undefined && ordinal === 0) return null; // "0FR" is invalid per RFC
  return ordinal !== undefined ? { dow, ordinal } : { dow };
}

/** All days in [first, last] falling on `dow`, or the `ordinal`-th of them. */
function weekdaysIn(first: number, last: number, e: BydayEntry): number[] {
  const firstHit = first + ((e.dow - dowOf(first) + 7) % 7);
  if (e.ordinal === undefined) {
    const out: number[] = [];
    for (let n = firstHit; n <= last; n += 7) out.push(n);
    return out;
  }
  if (e.ordinal > 0) {
    const n = firstHit + (e.ordinal - 1) * 7;
    return n <= last ? [n] : [];
  }
  const lastHit = last - ((dowOf(last) - e.dow + 7) % 7);
  const n = lastHit + (e.ordinal + 1) * 7;
  return n >= first ? [n] : [];
}

/** Position (1-based from the start, and negative from the end) of `n`'s weekday in its month. */
function matchesBydayInMonth(n: number, e: BydayEntry): boolean {
  if (dowOf(n) !== e.dow) return false;
  if (e.ordinal === undefined) return true;
  const { y, m0, d } = ymdOf(n);
  const dim = daysInMonth(y, m0);
  const fromStart = Math.floor((d - 1) / 7) + 1;
  const fromEnd = -(Math.floor((dim - d) / 7) + 1);
  return e.ordinal === fromStart || e.ordinal === fromEnd;
}

function resolveMonthday(y: number, m0: number, md: number): number | null {
  const dim = daysInMonth(y, m0);
  const d = md > 0 ? md : dim + md + 1;
  return d >= 1 && d <= dim ? dayNum(y, m0, d) : null;
}

/**
 * Runaway-loop backstop for expansion. Normal termination is rangeEnd/UNTIL/
 * COUNT; this only guards against a pathological rule that never produces a
 * date (e.g. BYMONTH=2;BYMONTHDAY=30) combined with a far rangeEnd.
 */
const STEP_SAFETY_CAP = 100_000;

interface Expander {
  /** Sorted candidate days of period `p` (BYSETPOS applied). */
  candidates(p: number): number[];
  /** First day of period `p` (loop termination). */
  periodStart(p: number): number;
  /** A period index at or before the one containing `day` (≥ 0). */
  periodBefore(day: number): number;
}

function makeExpander(r: ParsedRRule, start: number): Expander {
  const { y: sy, m0: sm, d: sd } = ymdOf(start);
  const entries = (r.byday ?? []).map(parseBydayEntry).filter((e): e is BydayEntry => e !== null);
  const hasByday = entries.length > 0;
  const bymonth = r.bymonth ? new Set(r.bymonth) : null;
  const bymonthday = r.bymonthday ?? null;
  const wkst = r.wkst ?? 1;
  const interval = r.interval;

  const monthOk = (n: number) => !bymonth || bymonth.has(ymdOf(n).m0 + 1);
  const monthdayOk = (n: number) => {
    if (!bymonthday) return true;
    const { y, m0 } = ymdOf(n);
    return bymonthday.some((md) => resolveMonthday(y, m0, md) === n);
  };
  // BYDAY as a filter (DAILY/WEEKLY, or MONTHLY/YEARLY when BYMONTHDAY is set):
  // ordinals count inside the month.
  const bydayOk = (n: number) => !hasByday || entries.some((e) => matchesBydayInMonth(n, e));
  const plainBydayOk = (n: number) => !hasByday || entries.some((e) => e.dow === dowOf(n));

  /** Candidate days of one month for MONTHLY/YEARLY. */
  const monthDays = (y: number, m0: number): number[] => {
    if (bymonthday) {
      const out: number[] = [];
      for (const md of bymonthday) {
        const n = resolveMonthday(y, m0, md);
        if (n !== null && bydayOk(n)) out.push(n);
      }
      return out;
    }
    if (hasByday) {
      const first = dayNum(y, m0, 1);
      const last = first + daysInMonth(y, m0) - 1;
      return entries.flatMap((e) => weekdaysIn(first, last, e));
    }
    return sd <= daysInMonth(y, m0) ? [dayNum(y, m0, sd)] : []; // no such day → skip
  };

  const finish = (days: number[]): number[] => {
    const set = Array.from(new Set(days)).sort((a, b) => a - b);
    if (!r.bysetpos || set.length === 0) return set;
    const picked: number[] = [];
    for (const pos of r.bysetpos) {
      const idx = pos > 0 ? pos - 1 : set.length + pos;
      if (idx >= 0 && idx < set.length) picked.push(set[idx]);
    }
    return Array.from(new Set(picked)).sort((a, b) => a - b);
  };

  switch (r.freq) {
    case "DAILY":
      return {
        periodStart: (p) => start + interval * p,
        periodBefore: (day) => Math.max(0, Math.floor((day - start) / interval) - 1),
        candidates: (p) => {
          const n = start + interval * p;
          return finish(monthOk(n) && monthdayOk(n) && plainBydayOk(n) ? [n] : []);
        },
      };
    case "WEEKLY": {
      const week0 = start - ((dowOf(start) - wkst + 7) % 7);
      const dows = hasByday ? Array.from(new Set(entries.map((e) => e.dow))) : [dowOf(start)];
      return {
        periodStart: (p) => week0 + 7 * interval * p,
        periodBefore: (day) => Math.max(0, Math.floor((day - week0) / (7 * interval)) - 1),
        candidates: (p) => {
          const ws = week0 + 7 * interval * p;
          const days = dows.map((dow) => ws + ((dow - wkst + 7) % 7));
          return finish(days.filter((n) => monthOk(n) && monthdayOk(n)));
        },
      };
    }
    case "MONTHLY": {
      const base = sy * 12 + sm;
      const ym = (p: number) => {
        const total = base + interval * p;
        return { y: Math.floor(total / 12), m0: ((total % 12) + 12) % 12 };
      };
      return {
        periodStart: (p) => { const { y, m0 } = ym(p); return dayNum(y, m0, 1); },
        periodBefore: (day) => {
          const { y, m0 } = ymdOf(day);
          return Math.max(0, Math.floor((y * 12 + m0 - base) / interval) - 1);
        },
        candidates: (p) => {
          const { y, m0 } = ym(p);
          if (bymonth && !bymonth.has(m0 + 1)) return [];
          return finish(monthDays(y, m0));
        },
      };
    }
    case "YEARLY":
    default:
      return {
        periodStart: (p) => dayNum(sy + interval * p, 0, 1),
        periodBefore: (day) => Math.max(0, Math.floor((ymdOf(day).y - sy) / interval) - 1),
        candidates: (p) => {
          const y = sy + interval * p;
          if (bymonth) {
            return finish(Array.from(bymonth).flatMap((m) => monthDays(y, m - 1)));
          }
          if (bymonthday) {
            return finish(Array.from({ length: 12 }, (_, m0) => monthDays(y, m0)).flat());
          }
          if (hasByday) {
            // YEARLY + BYDAY without BYMONTH: anchored in the start month
            // ("FREQ=YEARLY;BYDAY=2SU" from May = 2nd Sunday in May). Strict
            // RFC 5545 would count the ordinal in the whole year; the files
            // that carry this form mean the start month (kept from before).
            return finish(monthDays(y, sm));
          }
          return finish(sd <= daysInMonth(y, sm) ? [dayNum(y, sm, sd)] : []); // 29 Feb → leap years only
        },
      };
  }
}

/**
 * Expand a recurring event into occurrence dates within [rangeStart, rangeEnd].
 * Returns an array of YYYY-MM-DD strings (excluding exdates).
 *
 * COUNT (when present) is the real series limit and is honoured from the series
 * start (exdated occurrences count, as in RFC 5545). Without COUNT the
 * expansion jumps straight to the range — a daily series that began years ago
 * costs the same as a new one.
 *
 * Occurrences before `startDate` are never produced; `startDate` itself only
 * counts when it matches the rule (no forced first occurrence).
 *
 * Per period (day / week / month / year, every INTERVAL-th) the candidate set
 * is built from BYMONTH / BYMONTHDAY / BYDAY (expanding or limiting as RFC 5545
 * §3.3.10 describes), then BYSETPOS picks from it. WEEKLY periods begin at
 * WKST (default Monday). Without BYxxx parts the start date's own day is used;
 * a day that does not exist in a month (31st, 29 Feb) is skipped.
 *
 * An rrule that cannot be parsed yields the start date alone — and only when
 * it lies in the range and is not exdated.
 */
export function expandRecurrence(
  startDate: string,
  rrule: string,
  rangeStart: string,
  rangeEnd: string,
  exdates?: string[],
): string[] {
  const start = dayOf(startDate);
  const rs = dayOf(rangeStart);
  const re = dayOf(rangeEnd);
  if (start === null || rs === null || re === null) return [];
  const exSet = new Set(exdates ?? []);

  const parsed = parseRRule(rrule);
  if (!parsed) {
    return start >= rs && start <= re && !exSet.has(startDate) ? [startDate] : [];
  }

  const until = parsed.until ? dayOf(parsed.until) : null;
  const lastDay = until !== null ? Math.min(until, re) : re;
  if (lastDay < start || lastDay < rs) return [];

  const ex = makeExpander(parsed, start);
  const results: string[] = [];
  let occurrences = 0;
  const p0 = parsed.count === undefined ? ex.periodBefore(Math.max(rs, start)) : 0;

  for (let p = p0; p - p0 < STEP_SAFETY_CAP; p++) {
    if (ex.periodStart(p) > lastDay) break;
    for (const n of ex.candidates(p)) {
      if (n < start) continue; // before the original start date
      if (n > lastDay) return results;
      if (parsed.count !== undefined && occurrences >= parsed.count) return results;
      occurrences++;
      if (n >= rs) {
        const ds = fmtDay(n);
        if (!exSet.has(ds)) results.push(ds);
      }
    }
    if (parsed.count !== undefined && occurrences >= parsed.count) break;
  }
  return results;
}

/**
 * Find the next occurrence date strictly after `afterDate` for a recurring
 * series anchored at `startDate`. Returns `null` when the series is exhausted
 * (UNTIL or COUNT reached, or no further occurrence within a multi-year
 * lookup window). Used by RoomTask-Recurrence (1172b), wo das Master-Objekt
 * pro Erledigung auf das nächste Vorkommen vorrückt.
 */
export function nextOccurrenceAfter(
  startDate: string,
  rrule: string,
  afterDate: string,
): string | null {
  if (!parseRRule(rrule)) return null;
  const after = dayOf(afterDate);
  if (after === null) return null;
  // Lookup mit wachsendem Fenster — yearly-interval=1 braucht ~366 Tage,
  // exotische Intervalle (z.B. INTERVAL=5 YEARLY) bekommen den 4000-Tage-Pass.
  for (const span of [400, 4000]) {
    const dates = expandRecurrence(startDate, rrule, afterDate, fmtDay(after + span));
    for (const d of dates) {
      if (d > afterDate) return d;
    }
  }
  return null;
}

/** Human-readable summary of an RRULE for display */
export function rruleLabel(rrule: string, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const parsed = parseRRule(rrule);
  if (!parsed) return "";
  const interval = parsed.interval;
  let base: string;
  switch (parsed.freq) {
    case "DAILY":
      base = interval === 1 ? t("calendar.recurDaily") : t("calendar.recurEveryNDays", { n: interval });
      break;
    case "WEEKLY":
      base = interval === 1 ? t("calendar.recurWeekly") : t("calendar.recurEveryNWeeks", { n: interval });
      break;
    case "MONTHLY":
      base = interval === 1 ? t("calendar.recurMonthly") : t("calendar.recurEveryNMonths", { n: interval });
      break;
    case "YEARLY":
      base = interval === 1 ? t("calendar.recurYearly") : t("calendar.recurEveryNYears", { n: interval });
      break;
  }
  // Ende-Bedingung anhängen (COUNT „endet nach Nx" / UNTIL „endet am Datum").
  if (parsed.count !== undefined) {
    return `${base} · ${t("calendar.recurEndAfterValue", { n: parsed.count })}`;
  }
  if (parsed.until) {
    return `${base} · ${t("calendar.recurEndOnValue", { date: formatUntilLabel(parsed.until) })}`;
  }
  return base;
}

/** Format a YYYY-MM-DD UNTIL date as DD.MM.YYYY for display. */
function formatUntilLabel(until: string): string {
  const [y, m, d] = until.split("-");
  return y && m && d ? `${d}.${m}.${y}` : until;
}
