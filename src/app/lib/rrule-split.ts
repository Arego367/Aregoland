/**
 * Splitting and moving a recurring series (Card 5.5) — "only this one",
 * "this and all following", drag of one occurrence. The rules run in the
 * core (`core/src/cards/day/mod.rs`, part `series`, card 5 in the cards module); this file
 * is their adapter (`day-core.ts`), with the same names and signatures.
 *
 * `rrule.ts` knows the rule; this file knows the SERIES: the rule together
 * with its start date and its `exdates`. Every change of scope has to carry
 * all three, otherwise the result drifts (Audit 2944b #5): exdates after the
 * cut belong to the new part, COUNT counts from the series start, and "this
 * and all following" on the FIRST occurrence leaves no head at all.
 *
 * Rules are edited part by part (`withRRulePart`) so parts this file does not
 * understand (BYMONTHDAY, BYSETPOS, WKST …) survive untouched. The records it
 * builds keep the member order of `{...master, …}` — members holding
 * `undefined` included — so what is stored and synced is what it was.
 */

import type { CalendarEvent } from "@/app/types";
import { askDay, spanFields } from "@/app/lib/day-core";
import { daysBetween, shiftDate, type ExpandInput } from "@/app/lib/event-span";

/** The raw value of one RRULE part (`COUNT`, `BYDAY`, …), upper-case key. */
export function rrulePart(rrule: string, key: string): string | undefined {
  return askDay<string | undefined>("series", "part", { rrule, key });
}

/**
 * The rule with one part set (or removed with `undefined`). Every other part
 * stays as it was and where it was; a new part is appended.
 */
export function withRRulePart(rrule: string, key: string, value: string | undefined): string {
  return askDay<string>("series", "withPart", { rrule, key, value });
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
  return askDay<boolean>("series", "same", { a, b });
}

/**
 * Occurrences of the series strictly before `date` — counted the way COUNT
 * counts them: from the series start, exdates included (RFC 5545 removes
 * EXDATE after COUNT is applied).
 */
export function occurrencesBefore(start: string, rrule: string, date: string): number {
  return askDay<number>("series", "before", { start, rrule, date });
}

/**
 * Does the series still have a single visible occurrence? An open series
 * (neither COUNT nor UNTIL) always has; a bounded one is expanded to its end.
 */
export function seriesHasOccurrences(ev: Pick<CalendarEvent, "date" | "rrule" | "exdates">): boolean {
  return askDay<boolean>("series", "hasOccurrences", { ev: spanFields(ev) });
}

/**
 * Move the weekday / day-of-month anchors of a rule along with its start date.
 * A series moved from Monday to Tuesday ("this and all following", or a drag)
 * has to say TU, otherwise its new start is not one of its own occurrences.
 * BYDAY moves (an ordinal one is taken again from the new start), one
 * BYMONTHDAY / BYMONTH follows the new start, UNTIL moves by the same number of
 * days, so the series keeps its length.
 */
export function shiftRRuleAnchors(rrule: string, fromDate: string, toDate: string): string {
  return askDay<string>("series", "shiftAnchors", { rrule, fromDate, toDate });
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
 * person changed in the form is taken as written. Exdates and skipped days
 * after the cut go with the tail, moved with it.
 */
export function splitSeriesAt(
  master: CalendarEvent,
  instanceDate: string,
  edited: CalendarEvent,
  newId: string,
): SeriesSplit {
  return askDay<SeriesSplit>("series", "split", { master, instanceDate, edited, newId });
}

/**
 * "This and all following" deleted: the head that stays, or `null` when the
 * whole series goes (cut at the first occurrence, or nothing visible left).
 */
export function truncateSeriesBefore(master: CalendarEvent, instanceDate: string): CalendarEvent | null {
  return askDay<CalendarEvent | null>("series", "truncate", { master, instanceDate });
}

/**
 * The start of the occurrence a day piece belongs to (5.4.4). A multi-day
 * occurrence is shown as one piece per day; "only this one" and the drag work
 * on the OCCURRENCE, whose start is what `exdates` and the scope cut need —
 * the tapped day can be its second or third day.
 */
export function occurrenceStartOf(ev: ExpandInput, pieceDate: string): string {
  return askDay<string>("series", "occurrenceStart", { ev: spanFields(ev), pieceDate });
}

/**
 * „Duplizieren" (5809): the copy of one appointment, with a fresh id. On a
 * series the copy starts at the occurrence the person tapped
 * (`occurrenceStart`, the occurrence's FIRST day — see `occurrenceStartOf`),
 * not at the series' first date: it is the series from there on, as "this and
 * all following" cuts it — COUNT is what is left, exdates and skipped days
 * after it come along, the end date moves with the start. The original series
 * is not touched. A copy never carries `splitFrom`: it is a new appointment,
 * not a piece of a series the invitees already agreed to.
 */
export function duplicateAt(
  ev: CalendarEvent,
  occurrenceStart: string | null | undefined,
  newId: string,
): CalendarEvent {
  let copy: CalendarEvent = { ...ev, id: newId };
  if (ev.rrule && occurrenceStart && occurrenceStart !== ev.date) {
    const endDate = ev.endDate && ev.endDate > ev.date
      ? shiftDate(occurrenceStart, daysBetween(ev.date, ev.endDate))
      : ev.endDate;
    copy = { ...splitSeriesAt(ev, occurrenceStart, { ...ev, date: occurrenceStart, endDate }, newId).tail, id: newId };
  }
  delete copy.splitFrom;
  return copy;
}
