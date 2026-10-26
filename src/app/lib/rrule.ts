/**
 * Minimal RRULE parser/expander (RFC 5545 subset) — the rules run in the
 * core (`core/src/cards/day/mod.rs`, part `rrule`, card 5 in the cards module); this file
 * is their adapter (`day-core.ts`), with the same names and signatures.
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
 * 0..99 stay years 0..99.
 */

import type { RecurrenceFreq } from "@/app/types";
import { askDay } from "@/app/lib/day-core";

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

/** Parse an RRULE string like "FREQ=WEEKLY;INTERVAL=2;COUNT=10" */
export function parseRRule(rrule: string): ParsedRRule | null {
  return askDay<ParsedRRule | null>("rrule", "parse", { rrule });
}

/** Build an RRULE string from components */
export function buildRRule(opts: {
  freq: RecurrenceFreq;
  interval?: number;
  count?: number;
  until?: string;
  byday?: string[];
}): string {
  return askDay<string>("rrule", "build", { opts });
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
  return askDay<boolean>("rrule", "editable", { rrule });
}

/**
 * Trim a recurring series so it ends strictly before `instanceDate`; every
 * other rule part is kept as written. With `startDate` (the series start —
 * always pass it) the answer is "" when no occurrence is left before the cut
 * (the caller must then REMOVE the series), and a COUNT series keeps COUNT as
 * the number of occurrences before the cut. Without `startDate` (legacy call)
 * the rule gets UNTIL = day before and COUNT is dropped.
 */
export function truncateRRuleBefore(rrule: string, instanceDate: string, startDate?: string): string {
  return askDay<string>("rrule", "truncate", { rrule, instanceDate, startDate });
}

/**
 * Expand a recurring event into occurrence dates within [rangeStart, rangeEnd].
 * Returns an array of YYYY-MM-DD strings (excluding exdates). COUNT counts from
 * the series start (exdated occurrences count, as in RFC 5545); without COUNT
 * the expansion jumps straight to the range. An rrule that cannot be parsed
 * yields the start date alone — and only when it lies in the range and is not
 * exdated.
 */
export function expandRecurrence(
  startDate: string,
  rrule: string,
  rangeStart: string,
  rangeEnd: string,
  exdates?: string[],
): string[] {
  return askDay<string[]>("rrule", "expand", { startDate, rrule, rangeStart, rangeEnd, exdates });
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
  return askDay<string | null>("rrule", "next", { startDate, rrule, afterDate });
}

/**
 * Human-readable summary of an RRULE for display. The core names the texts
 * (frequency, then the end „endet nach Nx" / „endet am Datum"); they are
 * looked up here, in this order.
 */
export function rruleLabel(rrule: string, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const parts = askDay<Array<[string] | [string, Record<string, unknown>]>>("rrule", "label", { rrule });
  return parts.map((p) => (p.length > 1 ? t(p[0], p[1]) : t(p[0]))).join(" · ");
}
