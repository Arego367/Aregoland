import type { BirthdayReminderRule } from "@/app/lib/day-layout";
import { askDay } from "@/app/lib/day-core";
import { toDateStr } from "@/app/lib/calendar-grid";
import { localZoneTable } from "@/app/lib/local-zone";

/**
 * Kalender-Geburtstage (`CalendarBirthday`, Datum als "MM-DD" + optionales
 * Jahr) — reine Rechnungen ohne Speicher und ohne Browser, damit Raster,
 * Verwaltung und Import dieselbe Antwort geben.
 *
 * 29. Februar: in Nicht-Schaltjahren steht der Geburtstag am 28. Februar —
 * er bleibt im Geburtsmonat, und an genau diesem Tag zählt auch das neue Alter.
 *
 * 4027 (card 5 part 10): the rules run in the core's cards module (part
 * `birthdays`, `core/src/cards/day/birthdays.rs`); this file is their
 * adapter. Stays here: the local day of `now` and the device's zone (the
 * platform knows them). Before the module stands a call throws
 * `CoreNotReady`; the views stand after it (card 0.134.5).
 */

const DAY_MS = 86_400_000;

/** Tage im Monat (`month` 1..12). Ohne Jahr zählt der 29. Februar als gültig. */
export function daysInMonth(month: number, year?: number): number {
  return askDay("birthdays", "daysInMonth", { month, year });
}

/** Gibt es diesen Tag? Ohne Jahr ist der 29.02. erlaubt (ein Schaltjahr gibt es immer). */
export function isValidDayMonth(day: number, month: number, year?: number): boolean {
  return askDay("birthdays", "validDayMonth", { day, month, year });
}

/**
 * Geburtstag im deutschen Format ("TT.MM." oder "TT.MM.JJJJ") zerlegen.
 * Unmögliche Tage (31.02., 30.02., 29.02. eines Nicht-Schaltjahres) → `null`.
 */
export function parseBirthdayDE(str: string): { day: number; month: number; year?: number } | null {
  return askDay("birthdays", "parseDE", { str });
}

/**
 * Der Tag ("YYYY-MM-DD"), an dem ein Geburtstag ("MM-DD") im Jahr `year`
 * steht — der 29.02. rückt in Nicht-Schaltjahren auf den 28.02.
 * `null` bei einem unlesbaren oder unmöglichen Datum.
 */
export function birthdayDateInYear(mmdd: string, year: number): string | null {
  return askDay("birthdays", "dateInYear", { mmdd, year });
}

/**
 * Alter heute und das nächste Alter. `null` ohne Geburtsjahr, bei einem
 * unlesbaren Datum oder wenn das Geburtsjahr in der Zukunft liegt (kein
 * negatives Alter). Am Geburtstag selbst gilt schon das neue Alter (§5.47).
 */
export function birthdayAges(
  mmdd: string,
  birthYear: number | undefined,
  now: Date = new Date(),
): { current: number; next: number } | null {
  return askDay("birthdays", "ages", { mmdd, birthYear, year: now.getFullYear(), today: toDateStr(now) });
}

/**
 * When one reminder rule of Settings → Alltag → Geburtstage fires: so many
 * days, weeks or months before the birthday, at the same wall-clock time.
 * Months count in the calendar — one month before 31 March is the last day
 * of February, not 3 March. The core reads the zone from the table the
 * platform measures, from far enough back for the rule to a day after.
 * `back` only sizes that table (at most 1200 months, 31 days each, plus two):
 * which span of the device's zone to measure is platform glue, the date
 * itself is the core's (4460dg).
 */
export function birthdayReminderDate(birthday: Date, rule: BirthdayReminderRule): Date {
  const at = birthday.getTime();
  const back = Math.min(Math.abs(Number(rule?.count)) || 0, 1200);
  const zone = localZoneTable(at - (back * 31 + 2) * DAY_MS, at + DAY_MS, DAY_MS);
  return new Date(askDay<number>("birthdays", "reminderDate", { at, rule, zone }));
}
