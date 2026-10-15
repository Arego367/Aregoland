import type { BirthdayReminderRule } from "@/app/lib/day-layout";

/**
 * Kalender-Geburtstage (`CalendarBirthday`, Datum als "MM-DD" + optionales
 * Jahr) — reine Rechnungen ohne Speicher und ohne Browser, damit Raster,
 * Verwaltung und Import dieselbe Antwort geben.
 *
 * 29. Februar: in Nicht-Schaltjahren steht der Geburtstag am 28. Februar —
 * er bleibt im Geburtsmonat, und an genau diesem Tag zählt auch das neue Alter.
 */

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Tage im Monat (`month` 1..12). Ohne Jahr zählt der 29. Februar als gültig. */
export function daysInMonth(month: number, year?: number): number {
  if (month === 2) return year === undefined || isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Gibt es diesen Tag? Ohne Jahr ist der 29.02. erlaubt (ein Schaltjahr gibt es immer). */
export function isValidDayMonth(day: number, month: number, year?: number): boolean {
  if (!Number.isInteger(day) || !Number.isInteger(month)) return false;
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(month, year);
}

/**
 * Geburtstag im deutschen Format ("TT.MM." oder "TT.MM.JJJJ") zerlegen.
 * Unmögliche Tage (31.02., 30.02., 29.02. eines Nicht-Schaltjahres) → `null`.
 */
export function parseBirthdayDE(str: string): { day: number; month: number; year?: number } | null {
  const parts = str.split('.');
  if (parts.length < 2) return null;
  const day = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const rawYear = parts[2] ? parseInt(parts[2], 10) : NaN;
  const year = Number.isFinite(rawYear) && rawYear > 0 ? rawYear : undefined;
  if (!isValidDayMonth(day, month, year)) return null;
  return { day, month, year };
}

/**
 * Der Tag ("YYYY-MM-DD"), an dem ein Geburtstag ("MM-DD") im Jahr `year`
 * steht — der 29.02. rückt in Nicht-Schaltjahren auf den 28.02.
 * `null` bei einem unlesbaren oder unmöglichen Datum.
 */
export function birthdayDateInYear(mmdd: string, year: number): string | null {
  const [mm, dd] = mmdd.split('-').map((s) => parseInt(s, 10));
  if (!isValidDayMonth(dd, mm)) return null;
  const day = mm === 2 && dd === 29 && !isLeapYear(year) ? 28 : dd;
  return `${String(year).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Alter heute und das nächste Alter. `null` ohne Geburtsjahr, bei einem
 * unlesbaren Datum oder wenn das Geburtsjahr in der Zukunft liegt (kein
 * negatives Alter).
 */
export function birthdayAges(
  mmdd: string,
  birthYear: number | undefined,
  now: Date = new Date(),
): { current: number; next: number } | null {
  if (!birthYear) return null;
  const y = now.getFullYear();
  const thisYear = birthdayDateInYear(mmdd, y);
  if (!thisYear) return null;
  const todayStr = `${String(y).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Strikt `>`: am Geburtstag selbst gilt schon das neue Alter (§5.47).
  const isFuture = thisYear > todayStr;
  const turnsNow = y - birthYear;
  const current = isFuture ? turnsNow - 1 : turnsNow;
  if (current < 0) return null;
  return { current, next: current + 1 };
}

/**
 * When one reminder rule of Settings → Alltag → Geburtstage fires: so many
 * days, weeks or months before the birthday, at the same wall-clock time.
 * Months count in the calendar — one month before 31 March is the last day
 * of February, not 3 March.
 */
export function birthdayReminderDate(birthday: Date, rule: BirthdayReminderRule): Date {
  const d = new Date(birthday.getFullYear(), birthday.getMonth(), birthday.getDate(), birthday.getHours(), birthday.getMinutes());
  if (rule.unit === "days") d.setDate(d.getDate() - rule.count);
  else if (rule.unit === "weeks") d.setDate(d.getDate() - rule.count * 7);
  else {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() - rule.count);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
  }
  return d;
}
