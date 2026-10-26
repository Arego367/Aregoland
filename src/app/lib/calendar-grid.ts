/**
 * Pure calendar date/grid helpers, extracted from CalendarScreen so the
 * date logic can be unit-tested in isolation (Aufgabe 324).
 *
 * Three concern areas — each had an audit-found bug in the 309-Cluster:
 *   • Month grid build (getMonthGrid)                 — empty/invalid date broke the grid (309a)
 *   • Rolling dates incl. DST boundaries (computeRollingDates*) — weekday filter jumped days (309b)
 *   • Year-picker bounds + virtualization (visibleYears*)       — 9999-button picker (309c)
 *
 * All date arithmetic uses local-time calendar fields (localDate(y, m, d) +
 * setDate/setMonth/setFullYear). That is DST-safe for date-only values in
 * zones whose transitions happen away from midnight (e.g. Europe/Berlin at
 * 02:00↔03:00): adding one calendar day never skips or duplicates a date.
 *
 * 3897a: the rolling days of „Tage" (count, weekdays, the next and previous
 * days) run in the core (card 5, `core/src/cards/day/frame.rs`); those
 * functions are adapters, and the anchor's clock time is laid on each day.
 * **Stays here, and why:** the Date helpers (`localDate`, `toDateStr`,
 * `todayLocal`, `parseDate`, `pickerStart`, `weekdayMon`), the month grid and
 * the year view — the shared date picker and the screens and stores of other
 * cards (Profil, Kreis, absences, budgets) use them, also before the cards
 * module stands, and they hand back the platform's `Date` in the device's
 * zone; the core's own local-date arithmetic is the occurrence model's
 * (`span`).
 */
import { askDay } from "@/app/lib/day-core";

/**
 * A local-midnight Date for a calendar date (month 0-based). Goes through
 * setFullYear: `new Date(y, m, d)` maps the years 0..99 to 1900..1999, and the
 * year picker offers 1..9999.
 */
export function localDate(year: number, month: number, day: number): Date {
  const d = new Date(2000, 0, 1);
  d.setFullYear(year, month, day);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Format a Date as a local-time YYYY-MM-DD string (year always four digits). */
export function toDateStr(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Today's LOCAL calendar day as `YYYY-MM-DD` (2912x). Events, tasks, absences
 * and ledgers store local wall-clock days; `new Date().toISOString().slice(0, 10)`
 * is the UTC day and reads "yesterday" between local midnight and the UTC
 * offset. Every "today" that means the person's calendar day goes through here.
 */
export function todayLocal(): string {
  return toDateStr(new Date());
}

/** Parse a YYYY-MM-DD string into a local-midnight Date (years 0..99 kept). */
export function parseDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return new Date(NaN);
  return localDate(y, m - 1, d);
}

/**
 * Where the date picker opens: the given day, or `fallback` when the value is
 * not a clean `YYYY-MM-DD` (3200, audit P4-1). The value comes from callers and
 * from stored or synced records (`03-15`, `2026-03-13T10:00`); an invalid date
 * makes `Intl.DateTimeFormat#format` throw in the sheet's render, and the sheet
 * is mounted while closed — one such record crashed the whole editor screen.
 */
export function pickerStart(value: string | undefined, fallback: Date): Date {
  if (!value) return fallback;
  const d = parseDate(value);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

/** Monday-based weekday number (0=Mon, 6=Sun). */
export function weekdayMon(d: Date): number {
  return (d.getDay() + 6) % 7;
}

/**
 * Build the month grid as rows of 7 cells. Leading/trailing cells outside the
 * month are `null`. The first column is always Monday; the result always has a
 * whole number of weeks (cells.length is a multiple of 7).
 */
export function getMonthGrid(year: number, month: number): (Date | null)[][] {
  const first = localDate(year, month, 1);
  const startPad = weekdayMon(first);
  const daysInMonth = localDate(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = [];
  for (let i = 0; i < startPad; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(localDate(year, month, d));
  while (cells.length % 7 !== 0) cells.push(null);
  const rows: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

/** Most days a rolling view shows at once (a stored or synced value above is cut). */
export const ROLLING_MAX_COUNT = 31;

/**
 * Day count of a rolling view, made safe: a whole number in 1..ROLLING_MAX_COUNT.
 * A stored config can carry anything (2.5, "7", NaN, 10000) — the loop below
 * would otherwise run fractional or until its safety stop.
 */
export function rollingCount(count: unknown): number {
  return askDay<number>("grid", "count", { count });
}

/** Selected weekdays made safe: whole numbers 0..6 (Mon=0), no duplicates, sorted. */
export function rollingDays(days: unknown): number[] {
  return askDay<number[]>("grid", "days", { days });
}

/** The core's days back as Dates, each with the anchor's clock time. */
function onAnchor(anchor: Date, days: string[]): Date[] {
  return days.map((day) => {
    const [y, m, d] = day.split("-").map(Number);
    const out = new Date(anchor);
    out.setFullYear(y, m - 1, d);
    return out;
  });
}

/** Compute the N next selected-weekday dates starting from `anchor`.
 *  `selectedDays` uses Mon=0 convention. In single-day mode (count <= 1) the
 *  weekday filter is neutralized — the picked day is shown as-is, even if its
 *  weekday is deselected (the filter UI is hidden there and would otherwise
 *  silently jump to a different day). */
export function computeRollingDates(anchor: Date, count: number, selectedDays: number[]): Date[] {
  return onAnchor(anchor, askDay<string[]>("grid", "rolling", { anchor: toDateStr(anchor), count, days: selectedDays }));
}

/** Compute N previous selected-weekday dates ending before `anchor` (reverse).
 *  In single-day mode (count <= 1) the weekday filter is neutralized (see
 *  computeRollingDates) so prev-navigation steps to the actual previous day. */
export function computeRollingDatesBefore(anchor: Date, count: number, selectedDays: number[]): Date[] {
  return onAnchor(anchor, askDay<string[]>("grid", "rollingBefore", { anchor: toDateStr(anchor), count, days: selectedDays }));
}

// ── Year view of the date picker (3300b) ────────────────────────────────────
// Every year from 1 to 9999 can be chosen: the view pages in twelves (four by
// three) and also takes a typed year. Pure, so the bounds are tested.

export const YEAR_PICKER_START = 1;
export const YEAR_PICKER_END = 9999;
/** Years shown at once in the year view, four by three. */
export const YEARS_PER_PAGE = 12;

/** First year of the page that shows `year` near its middle, kept inside 1..9999. */
export function yearPageStart(year: number): number {
  return Math.max(YEAR_PICKER_START, Math.min(YEAR_PICKER_END - YEARS_PER_PAGE + 1, year - 4));
}
