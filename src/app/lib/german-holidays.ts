/**
 * Public holidays of the German states (Stundenplan 4234, card 11 11.31) —
 * computed on the device, no server, no list to download.
 *
 * Only the days a school is closed on a weekday count; Easter Sunday and
 * Whit Sunday (Brandenburg) fall on a Sunday and are left out. Holidays that
 * hold only in parts of a state (Fronleichnam in parts of Saxony and
 * Thuringia, Mariä Himmelfahrt in Bavarian communities, the Augsburg peace
 * festival) are left out too: the plan cannot know the community, and a
 * missing free day is entered by hand, a wrong one would hide the lessons.
 * One-off holidays (Berlin 8 May 2025) are not computed.
 *
 * The names are i18n keys (`kreis.holiday<Key>`), so the reader's language
 * names them.
 *
 * Since 4460d the rules — the states, Easter, which day is a holiday where —
 * are card 11's in the core (part `groupTimetable`,
 * `core/src/cards/circle/holidays.rs`, cards module: the timetable that asks
 * them stands after it). This file is the adapter.
 */
import { circleRead } from "@/app/lib/core/circle-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";

type StateCode = "BW" | "BY" | "BE" | "BB" | "HB" | "HH" | "HE" | "MV" | "NI" | "NW" | "RP" | "SL" | "SN" | "ST" | "SH" | "TH";

/** The 16 states by their usual short code (the core's list, read on first use). */
export const GERMAN_STATES: readonly StateCode[] = filledOnTouch<StateCode[]>([], (t) => {
  t.push(...circleRead<StateCode[]>("groupTimetable", { q: "states" }));
});
export type GermanState = StateCode;

export interface PublicHoliday {
  /** `YYYY-MM-DD` */
  date: string;
  /** The i18n key suffix: `kreis.holiday${key}`. */
  key: string;
}

/** Easter Sunday (Gregorian, anonymous algorithm) as month and day. */
export function easterSunday(year: number): { month: number; day: number } {
  const [month, day] = circleRead<[number, number]>("groupTimetable", { q: "easter", year });
  return { month, day };
}

/** The public holidays of `state` in `year`, by date. Unknown state: none. */
export function publicHolidays(state: string, year: number): PublicHoliday[] {
  return circleRead<PublicHoliday[]>("groupTimetable", { q: "holidays", state, year });
}
