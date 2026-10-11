/**
 * Splitting and moving a recurring series (Card 5.5) — "only this one",
 * "this and all following", drag of one occurrence.
 *
 * `rrule.ts` knows the rule; this file knows the SERIES: the rule together
 * with its start date and its `exdates`. Every change of scope has to carry
 * all three, otherwise the result drifts (Audit 2944b #5):
 *  - exdates after the cut belong to the new part — left on the old head they
 *    were simply lost and deleted occurrences came back;
 *  - COUNT counts from the series start — the new part only gets what is left,
 *    instead of starting at the full number again;
 *  - "this and all following" on the FIRST occurrence leaves no head at all —
 *    a head with UNTIL before its start was an invisible series that still
 *    travelled to every device.
 *
 * Rules are edited part by part (`withRRulePart`) so parts this file does not
 * understand (BYMONTHDAY, BYSETPOS, WKST …) survive untouched.
 */

import type { CalendarEvent } from "@/app/types";
import { expandRecurrence, parseRRule, truncateRRuleBefore } from "@/app/lib/rrule";
import { daysBetween, expandEventSegments, occurrenceSkipDays, shiftDate, type ExpandInput } from "@/app/lib/event-span";

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

/** The raw value of one RRULE part (`COUNT`, `BYDAY`, …), upper-case key. */
export function rrulePart(rrule: string, key: string): string | undefined {
  const want = key.toUpperCase();
  for (const segment of rrule.split(";")) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    if (segment.slice(0, eq).trim().toUpperCase() === want) return segment.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * The rule with one part set (or removed with `undefined`). Every other part
 * stays as it was and where it was; a new part is appended.
 */
export function withRRulePart(rrule: string, key: string, value: string | undefined): string {
  const want = key.toUpperCase();
  const out: string[] = [];
  let done = false;
  for (const segment of rrule.split(";")) {
    if (!segment.trim()) continue;
    const eq = segment.indexOf("=");
    const k = eq > 0 ? segment.slice(0, eq).trim().toUpperCase() : "";
    if (k === want) {
      if (value !== undefined && !done) out.push(`${want}=${value}`);
      done = true;
      continue;
    }
    out.push(segment);
  }
  if (!done && value !== undefined) out.push(`${want}=${value}`);
  return out.join(";");
}

/**
 * Two rules mean the same (part order and case do not matter). The form
 * rebuilds an imported rule in its own spelling — without `INTERVAL=1` and
 * `WKST=MO` (the defaults), UNTIL as a bare date, BYDAY Monday-first — so
 * those spellings count as equal; otherwise "this and all following" on an
 * untouched imported rule took it as changed and restarted COUNT and dropped
 * the exdates.
 */
export function sameRRule(a: string | undefined, b: string | undefined): boolean {
  const norm = (r: string | undefined) =>
    (r ?? "")
      .trim()
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((s) => {
        const eq = s.indexOf("=");
        if (eq <= 0) return s.trim().toUpperCase();
        const key = s.slice(0, eq).trim().toUpperCase();
        let val = s.slice(eq + 1).trim().toUpperCase();
        if (key === "INTERVAL" && /^\+?0*1$/.test(val)) return "";
        if (key === "WKST" && val === "MO") return "";
        if (key === "UNTIL") val = val.replace(/T.*$/, "").replace(/-/g, "");
        if (key === "BYDAY") val = val.split(",").map((c) => c.trim()).filter(Boolean).sort().join(",");
        return `${key}=${val}`;
      })
      .filter(Boolean)
      .sort()
      .join(";");
  return norm(a) === norm(b);
}

function compactDate(date: string): string {
  return date.replace(/-/g, "");
}

function untilDateOf(rrule: string): string | undefined {
  const raw = rrulePart(rrule, "UNTIL");
  if (!raw) return undefined;
  const cleaned = raw.replace(/T.*$/, "").replace(/-/g, "");
  return cleaned.length === 8 ? `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}` : undefined;
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(2000, 0, 1);
  dt.setFullYear(y, m - 1, d);
  return dt.getDay();
}

function daysInMonthOf(date: string): number {
  const [y, m] = date.split("-").map(Number);
  const dt = new Date(2000, 0, 1);
  dt.setFullYear(y, m, 0);
  return dt.getDate();
}

/**
 * Occurrences of the series strictly before `date` — counted the way COUNT
 * counts them: from the series start, exdates included (RFC 5545 removes
 * EXDATE after COUNT is applied).
 */
export function occurrencesBefore(start: string, rrule: string, date: string): number {
  if (date <= start) return 0;
  return expandRecurrence(start, rrule, start, shiftDate(date, -1)).length;
}

/**
 * Does the series still have a single visible occurrence? An open series
 * (neither COUNT nor UNTIL) always has; a bounded one is expanded to its end.
 */
export function seriesHasOccurrences(ev: Pick<CalendarEvent, "date" | "rrule" | "exdates">): boolean {
  if (!ev.rrule) return true;
  const parsed = parseRRule(ev.rrule);
  if (!parsed) return true;
  if (parsed.count === undefined && !parsed.until) return true;
  const end = parsed.until ?? "9999-12-31";
  if (end < ev.date) return false;
  return expandRecurrence(ev.date, ev.rrule, ev.date, end, ev.exdates).length > 0;
}

/**
 * Move the weekday / day-of-month anchors of a rule along with its start date.
 * A series moved from Monday to Tuesday ("this and all following", or a drag)
 * has to say TU, otherwise its new start is not one of its own occurrences.
 *
 * - BYDAY without ordinal ("MO,WE"): every weekday moves by the shift.
 * - one BYDAY with ordinal ("2TH", "-1FR"): taken again from the new start
 *   (its weekday and its week in the month; a last-of-month stays "last").
 *   Several ordinal codes move their weekday and keep their ordinal.
 * - one BYMONTHDAY: the new start's day (a negative one counts from the end).
 * - one BYMONTH: the new start's month.
 * UNTIL moves by the same number of days, so the series keeps its length.
 */
export function shiftRRuleAnchors(rrule: string, fromDate: string, toDate: string): string {
  const delta = daysBetween(fromDate, toDate);
  if (delta === 0) return rrule;
  let rule = rrule;
  const byday = rrulePart(rule, "BYDAY");
  if (byday) {
    const codes = byday.split(",").map((c) => c.trim().toUpperCase()).filter(Boolean);
    const parsed = codes.map((c) => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(c));
    if (parsed.every((m) => m !== null)) {
      const shift = ((delta % 7) + 7) % 7;
      const moved = parsed.map((m) => {
        const ordinal = m![1];
        const dow = WEEKDAY_CODES.indexOf(m![2] as (typeof WEEKDAY_CODES)[number]);
        if (ordinal && parsed.length === 1) {
          const day = Number(toDate.slice(8, 10));
          const wd = WEEKDAY_CODES[weekdayOf(toDate)];
          if (Number(ordinal) < 0) {
            const fromEnd = Math.floor((daysInMonthOf(toDate) - day) / 7) + 1;
            return `-${fromEnd}${wd}`;
          }
          return `${Math.floor((day - 1) / 7) + 1}${wd}`;
        }
        return `${ordinal ?? ""}${WEEKDAY_CODES[(dow + shift) % 7]}`;
      });
      // Plain codes stay in Monday-first order (as the form writes them), without duplicates.
      const mondayFirst = (c: string) => (WEEKDAY_CODES.indexOf(c.slice(-2) as (typeof WEEKDAY_CODES)[number]) + 6) % 7;
      const unique = [...new Set(moved)];
      if (unique.every((c) => c.length === 2)) unique.sort((a, b) => mondayFirst(a) - mondayFirst(b));
      rule = withRRulePart(rule, "BYDAY", unique.join(","));
    }
  }
  const bymonthday = rrulePart(rule, "BYMONTHDAY");
  if (bymonthday && /^[+-]?\d+$/.test(bymonthday.trim())) {
    const n = Number(bymonthday);
    const day = Number(toDate.slice(8, 10));
    const value = n < 0 ? -(daysInMonthOf(toDate) - day + 1) : day;
    rule = withRRulePart(rule, "BYMONTHDAY", String(value));
  }
  const bymonth = rrulePart(rule, "BYMONTH");
  if (bymonth && /^\d+$/.test(bymonth.trim())) {
    rule = withRRulePart(rule, "BYMONTH", String(Number(toDate.slice(5, 7))));
  }
  const until = untilDateOf(rule);
  if (until) rule = withRRulePart(rule, "UNTIL", compactDate(shiftDate(until, delta)));
  return rule;
}

export interface SeriesSplit {
  /**
   * The series up to the day before the cut, with the exdates that lie
   * before it. `null` when the cut is at (or before) the first occurrence —
   * then nothing of the old series stays, and the tail takes its place.
   */
  head: CalendarEvent | null;
  /**
   * The series from the cut on, with the edited values. Its id is the old
   * one when there is no head (the series is simply changed), otherwise the
   * caller's new id.
   */
  tail: CalendarEvent;
}

/**
 * "This and all following": cut `master` at the occurrence `instanceDate` and
 * let `edited` (the values from the form or the drag; `edited.date` is the new
 * start, which may differ from `instanceDate`) carry on from there.
 *
 * When `edited.rrule` is the master's rule unchanged, the rule is continued:
 * COUNT becomes what is left, the anchors move with the start. A rule the
 * person changed in the form is taken as written.
 */
export function splitSeriesAt(
  master: CalendarEvent,
  instanceDate: string,
  edited: CalendarEvent,
  newId: string,
): SeriesSplit {
  const rule = master.rrule ?? "";
  const before = rule ? occurrencesBefore(master.date, rule, instanceDate) : 0;
  const continued = !!rule && !!edited.rrule && sameRRule(edited.rrule, rule);

  let tailRule = edited.rrule;
  if (continued) {
    let r = rule;
    const parsed = parseRRule(r);
    if (parsed?.count !== undefined) {
      r = withRRulePart(r, "COUNT", String(Math.max(1, parsed.count - before)));
    }
    tailRule = shiftRRuleAnchors(r, instanceDate, edited.date);
  }

  // Exdates after the cut go with the tail — moved with it, so the same
  // occurrences stay deleted. The cut occurrence itself is the edited one.
  const delta = daysBetween(instanceDate, edited.date);
  const tailExdates = continued
    ? (master.exdates ?? []).filter((d) => d > instanceDate).map((d) => shiftDate(d, delta))
    : [];
  const headExdates = (master.exdates ?? []).filter((d) => d < instanceDate);
  // Skipped days (`skipDays`, 3196) split the same way. With a changed rule
  // only those of the cut occurrence stay — the others belonged to
  // occurrences that no longer exist as they were.
  const tailSkipDays = continued
    ? (master.skipDays ?? []).filter((d) => d >= instanceDate).map((d) => shiftDate(d, delta)).sort()
    : (occurrenceSkipDays(master, instanceDate, edited.date) ?? []);

  const head: CalendarEvent | null = before === 0
    ? null
    : {
        ...master,
        rrule: truncateRRuleBefore(rule, instanceDate),
        exdates: headExdates.length > 0 ? headExdates : undefined,
        skipDays: headSkipDays(master, instanceDate),
      };
  const tail: CalendarEvent = {
    ...edited,
    id: head ? newId : master.id,
    rrule: tailRule,
    exdates: tailExdates.length > 0 ? tailExdates.sort() : undefined,
    skipDays: tailSkipDays.length > 0 ? tailSkipDays : undefined,
  };
  return { head, tail };
}

/** The skipped days (`skipDays`) that stay with a head cut before `instanceDate`. */
function headSkipDays(master: CalendarEvent, instanceDate: string): string[] | undefined {
  const days = (master.skipDays ?? []).filter((d) => d < instanceDate);
  return days.length > 0 ? days : undefined;
}

/**
 * "This and all following" deleted: the head that stays, or `null` when the
 * whole series goes (cut at the first occurrence, or nothing visible left).
 */
export function truncateSeriesBefore(master: CalendarEvent, instanceDate: string): CalendarEvent | null {
  const rule = master.rrule ?? "";
  if (!rule || occurrencesBefore(master.date, rule, instanceDate) === 0) return null;
  const headExdates = (master.exdates ?? []).filter((d) => d < instanceDate);
  const head: CalendarEvent = {
    ...master,
    rrule: truncateRRuleBefore(rule, instanceDate),
    exdates: headExdates.length > 0 ? headExdates : undefined,
    skipDays: headSkipDays(master, instanceDate),
  };
  return seriesHasOccurrences(head) ? head : null;
}

/**
 * The start of the occurrence a day piece belongs to (5.4.4). A multi-day
 * occurrence is shown as one piece per day; "only this one" and the drag work
 * on the OCCURRENCE, whose start is what `exdates` and the scope cut need —
 * the tapped day can be its second or third day.
 */
export function occurrenceStartOf(ev: ExpandInput, pieceDate: string): string {
  const hit = expandEventSegments(ev, pieceDate, pieceDate).find((s) => s.date === pieceDate);
  return hit?.instanceDate ?? pieceDate;
}
