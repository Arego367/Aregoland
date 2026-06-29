/**
 * Minimal RRULE parser/expander (RFC 5545 subset).
 * Supports FREQ=DAILY|WEEKLY|MONTHLY|YEARLY, INTERVAL, COUNT, UNTIL, BYDAY.
 * BYDAY codes may carry an ordinal prefix for MONTHLY/YEARLY ("2TH" = 2nd
 * Thursday, "-1FR" = last Friday); WEEKLY uses plain codes ("MO","WE",…).
 * Exception dates (EXDATE) are handled externally via CalendarEvent.exdates.
 */

import type { RecurrenceFreq } from "@/app/types";

/** Wahl-Scope beim Bearbeiten/Löschen einer Instanz eines wiederkehrenden Termins. */
export type RecurrenceScope = 'one' | 'future' | 'all';

export interface ParsedRRule {
  freq: RecurrenceFreq;
  interval: number;
  count?: number;
  until?: string; // YYYY-MM-DD
  byday?: string[]; // e.g. ["MO","WE","FR"]
}

/** Parse an RRULE string like "FREQ=WEEKLY;INTERVAL=2;COUNT=10" */
export function parseRRule(rrule: string): ParsedRRule | null {
  if (!rrule) return null;
  const parts: Record<string, string> = {};
  for (const segment of rrule.split(";")) {
    const [key, val] = segment.split("=");
    if (key && val) parts[key.toUpperCase()] = val;
  }
  const freq = parts["FREQ"] as RecurrenceFreq | undefined;
  if (!freq || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;

  return {
    freq,
    interval: parts["INTERVAL"] ? Math.max(1, parseInt(parts["INTERVAL"], 10)) : 1,
    count: parts["COUNT"] ? parseInt(parts["COUNT"], 10) : undefined,
    until: parts["UNTIL"] ? normalizeUntilDate(parts["UNTIL"]) : undefined,
    byday: parts["BYDAY"] ? parts["BYDAY"].split(",") : undefined,
  };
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
 * Trim a recurring series so it ends strictly before `instanceDate`.
 * Sets UNTIL to the day before instanceDate (YYYYMMDD form per RFC 5545)
 * and drops COUNT — the two are mutually exclusive in iCal anyway.
 * Returns "" if the resulting series would be empty (UNTIL < startDate is left
 * to the caller; here we just compute the truncated rule).
 */
export function truncateRRuleBefore(rrule: string, instanceDate: string): string {
  const parsed = parseRRule(rrule);
  if (!parsed) return rrule;
  const dayBefore = (() => {
    const d = parseDateStr(instanceDate);
    d.setDate(d.getDate() - 1);
    return toDateStr(d);
  })();
  return buildRRule({
    freq: parsed.freq,
    interval: parsed.interval,
    until: dayBefore,
    byday: parsed.byday,
  });
}

function normalizeUntilDate(val: string): string {
  // Accept both YYYYMMDD and YYYY-MM-DD
  const cleaned = val.replace(/T.*$/, "").replace(/-/g, "");
  if (cleaned.length === 8) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`;
  }
  return val;
}

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseDateStr(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Number of days in a given month (month: 0=Jan..11=Dec). */
function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/**
 * The n-th candidate occurrence of a series, anchored at `start` (n=0 → start).
 *
 * Always computed from the anchor (never incrementally) so day-of-month never
 * drifts. For MONTHLY/YEARLY a candidate whose day-of-month does not exist in
 * the target month is skipped per RFC 5545 (returns null) — e.g. monthly from
 * the 31st skips February/April/…, yearly from 29 Feb skips non-leap years.
 * DAILY/WEEKLY never overflow and never return null.
 */
function nthOccurrence(start: Date, freq: RecurrenceFreq, interval: number, n: number): Date | null {
  if (n === 0) return new Date(start);
  switch (freq) {
    case "DAILY": {
      const d = new Date(start);
      d.setDate(start.getDate() + interval * n);
      return d;
    }
    case "WEEKLY": {
      const d = new Date(start);
      d.setDate(start.getDate() + 7 * interval * n);
      return d;
    }
    case "MONTHLY": {
      const totalMonths = start.getFullYear() * 12 + start.getMonth() + interval * n;
      const year = Math.floor(totalMonths / 12);
      const month = totalMonths % 12;
      const day = start.getDate();
      if (day > daysInMonth(year, month)) return null; // no such day → skip
      return new Date(year, month, day);
    }
    case "YEARLY": {
      const year = start.getFullYear() + interval * n;
      const month = start.getMonth();
      const day = start.getDate();
      if (day > daysInMonth(year, month)) return null; // e.g. 29 Feb in non-leap → skip
      return new Date(year, month, day);
    }
  }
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
  const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(code.trim().toUpperCase());
  if (!m) return null;
  const dow = BYDAY_TO_JS_DOW[m[2]];
  const ordinal = m[1] ? parseInt(m[1], 10) : undefined;
  if (ordinal !== undefined && ordinal === 0) return null; // "0FR" is invalid per RFC
  return ordinal !== undefined ? { dow, ordinal } : { dow };
}

/**
 * The date of the n-th `dow` weekday in a month (ordinal>0 counts from the
 * start, ordinal<0 from the end). Returns null when that occurrence does not
 * exist (e.g. a 5th Monday in a month with only four). month: 0=Jan..11=Dec.
 */
function nthWeekdayOfMonth(year: number, month: number, ordinal: number, dow: number): Date | null {
  const dim = daysInMonth(year, month);
  if (ordinal > 0) {
    const firstDow = new Date(year, month, 1).getDay();
    const day = 1 + ((dow - firstDow + 7) % 7) + (ordinal - 1) * 7;
    return day <= dim ? new Date(year, month, day) : null;
  }
  const lastDow = new Date(year, month, dim).getDay();
  const day = dim - ((lastDow - dow + 7) % 7) - (-ordinal - 1) * 7;
  return day >= 1 ? new Date(year, month, day) : null;
}

/** All dates in a month falling on `dow` (used for ordinal-less BYDAY codes). */
function allWeekdaysOfMonth(year: number, month: number, dow: number): Date[] {
  const out: Date[] = [];
  const dim = daysInMonth(year, month);
  for (let day = 1; day <= dim; day++) {
    if (new Date(year, month, day).getDay() === dow) out.push(new Date(year, month, day));
  }
  return out;
}

/**
 * Runaway-loop backstop for expansion when there is no COUNT and no UNTIL.
 * Normal termination is rangeEnd; this only guards against a pathological
 * rangeEnd far in the future. Sized well above any realistic view window
 * (covers daily expansion across centuries).
 */
const STEP_SAFETY_CAP = 100_000;

/** Start of ISO week (Monday) for a given date, time normalized to 00:00. */
function startOfIsoWeek(d: Date): Date {
  const out = new Date(d);
  const dow = out.getDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow; // shift to Monday
  out.setDate(out.getDate() + diff);
  out.setHours(0, 0, 0, 0);
  return out;
}

/**
 * Expand a recurring event into occurrence dates within [rangeStart, rangeEnd].
 * Returns an array of YYYY-MM-DD strings (excluding exdates).
 *
 * COUNT (when present) is the real series limit and is honoured from the series
 * start. Without COUNT the expansion is bounded by rangeEnd, so the result never
 * depends on how far in the past the series started — a daily series that began
 * years ago still shows up in any current window. STEP_SAFETY_CAP is only a
 * runaway-loop backstop, far above any realistic window.
 *
 * BYDAY (FREQ=WEEKLY): generates one occurrence per listed weekday in each
 * eligible week. INTERVAL gates eligible weeks (interval=2 → every second week,
 * anchored at startDate's ISO week). COUNT/UNTIL cap the result across all
 * weekdays in chronological order.
 *
 * BYDAY (FREQ=MONTHLY/YEARLY): ordinal codes pick the n-th weekday of the month
 * ("2TH" = 2nd Thursday, "-1FR" = last Friday); a plain code ("MO") matches
 * every such weekday in the month. YEARLY applies the rule in the start month,
 * every `interval` years. COUNT/UNTIL cap the result in chronological order.
 */
export function expandRecurrence(
  startDate: string,
  rrule: string,
  rangeStart: string,
  rangeEnd: string,
  exdates?: string[],
): string[] {
  const parsed = parseRRule(rrule);
  if (!parsed) return [startDate];

  const exSet = new Set(exdates ?? []);
  const rangeStartDate = parseDateStr(rangeStart);
  const rangeEndDate = parseDateStr(rangeEnd);
  const start = parseDateStr(startDate);
  const untilDate = parsed.until ? parseDateStr(parsed.until) : null;

  // BYDAY expansion path (FREQ=WEEKLY with at least one valid weekday code).
  if (parsed.freq === "WEEKLY" && parsed.byday && parsed.byday.length > 0) {
    const byDows = parsed.byday
      .map((c) => BYDAY_TO_JS_DOW[c.toUpperCase()])
      .filter((n): n is number => n !== undefined)
      .sort((a, b) => a - b);

    if (byDows.length > 0) {
      const results: string[] = [];
      const startWeek = startOfIsoWeek(start);
      // COUNT counts occurrences from the series start across all weekdays in
      // chronological order; without COUNT, rangeEnd terminates the loop.
      let weekIdx = 0;
      let occurrences = 0;
      while (weekIdx <= STEP_SAFETY_CAP) {
        if (parsed.count !== undefined && occurrences >= parsed.count) break;
        const weekStart = new Date(startWeek);
        weekStart.setDate(startWeek.getDate() + 7 * weekIdx);
        if (weekStart > rangeEndDate) break;
        if (weekIdx % parsed.interval === 0) {
          for (const dow of byDows) {
            const d = new Date(weekStart);
            // weekStart is Monday → offset = (target - 1) mod 7 (so MO=0, TU=1, ..., SU=6)
            d.setDate(weekStart.getDate() + ((dow + 6) % 7));
            if (d < start) continue; // before the original start date
            if (untilDate && d > untilDate) return results;
            if (d > rangeEndDate) break;
            if (parsed.count !== undefined && occurrences >= parsed.count) break;
            occurrences++;
            const ds = toDateStr(d);
            if (d >= rangeStartDate && !exSet.has(ds)) results.push(ds);
          }
        }
        weekIdx++;
      }
      return results;
    }
  }

  // BYDAY expansion path for MONTHLY/YEARLY ("n-th weekday of the month").
  // Google/Outlook export rules like FREQ=MONTHLY;BYDAY=2TH (2nd Thursday) or
  // BYDAY=-1FR (last Friday). For YEARLY the rule applies in the start month,
  // every `interval` years (BYMONTH is not parsed → anchored at startDate).
  if ((parsed.freq === "MONTHLY" || parsed.freq === "YEARLY") && parsed.byday && parsed.byday.length > 0) {
    const entries = parsed.byday
      .map(parseBydayEntry)
      .filter((e): e is BydayEntry => e !== null);

    if (entries.length > 0) {
      const results: string[] = [];
      const stepMonths = parsed.freq === "MONTHLY" ? parsed.interval : parsed.interval * 12;
      const baseTotal = start.getFullYear() * 12 + start.getMonth();
      let occurrences = 0; // valid occurrences from the series start (for COUNT)

      for (let step = 0; step < STEP_SAFETY_CAP; step++) {
        if (parsed.count !== undefined && occurrences >= parsed.count) break;
        const totalMonths = baseTotal + stepMonths * step;
        const year = Math.floor(totalMonths / 12);
        const month = totalMonths % 12;
        if (new Date(year, month, 1) > rangeEndDate) break;

        // Collect this month's candidate dates across all BYDAY entries, sorted
        // chronologically so COUNT/UNTIL apply in date order.
        const monthDates: Date[] = [];
        for (const e of entries) {
          if (e.ordinal !== undefined) {
            const d = nthWeekdayOfMonth(year, month, e.ordinal, e.dow);
            if (d) monthDates.push(d);
          } else {
            monthDates.push(...allWeekdaysOfMonth(year, month, e.dow));
          }
        }
        monthDates.sort((a, b) => a.getTime() - b.getTime());

        for (const d of monthDates) {
          if (d < start) continue; // before the original start date
          if (untilDate && d > untilDate) return results;
          if (d > rangeEndDate) return results;
          if (parsed.count !== undefined && occurrences >= parsed.count) break;
          occurrences++;
          const ds = toDateStr(d);
          if (d >= rangeStartDate && !exSet.has(ds)) results.push(ds);
        }
      }
      return results;
    }
  }

  // Default expansion (no BYDAY, or non-weekly freq).
  const results: string[] = [];
  let occurrences = 0; // valid occurrences from the series start (for COUNT)

  for (let step = 0; step < STEP_SAFETY_CAP; step++) {
    if (parsed.count !== undefined && occurrences >= parsed.count) break;
    const current = nthOccurrence(start, parsed.freq, parsed.interval, step);
    if (current === null) continue; // non-existent date (e.g. 31st of a short month) → skip
    if (untilDate && current > untilDate) break;
    if (current > rangeEndDate) break;

    occurrences++;
    const ds = toDateStr(current);
    if (current >= rangeStartDate && !exSet.has(ds)) {
      results.push(ds);
    }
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
  // Lookup mit wachsendem Fenster — yearly-interval=1 braucht ~366 Tage,
  // exotische Intervalle (z.B. INTERVAL=5 YEARLY) bekommen den 4000-Tage-Pass.
  for (const span of [400, 4000]) {
    const after = parseDateStr(afterDate);
    const rangeEnd = new Date(after);
    rangeEnd.setDate(rangeEnd.getDate() + span);
    const dates = expandRecurrence(startDate, rrule, afterDate, toDateStr(rangeEnd));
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
