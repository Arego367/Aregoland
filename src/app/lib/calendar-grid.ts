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
 */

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
  const n = typeof count === "number" ? count : Number(count);
  if (!Number.isFinite(n)) return 1;
  return Math.min(ROLLING_MAX_COUNT, Math.max(1, Math.floor(n)));
}

/** Selected weekdays made safe: whole numbers 0..6 (Mon=0), no duplicates, sorted. */
export function rollingDays(days: unknown): number[] {
  if (!Array.isArray(days)) return [];
  const out = new Set<number>();
  for (const d of days) {
    if (typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6) out.add(d);
  }
  return Array.from(out).sort((a, b) => a - b);
}

/** Compute the N next selected-weekday dates starting from `anchor`.
 *  `selectedDays` uses Mon=0 convention. In single-day mode (count <= 1) the
 *  weekday filter is neutralized — the picked day is shown as-is, even if its
 *  weekday is deselected (the filter UI is hidden there and would otherwise
 *  silently jump to a different day). */
export function computeRollingDates(anchor: Date, count: number, selectedDays: number[]): Date[] {
  count = rollingCount(count);
  selectedDays = rollingDays(selectedDays);
  if (selectedDays.length === 0) return [];
  const set = count <= 1 ? new Set([0, 1, 2, 3, 4, 5, 6]) : new Set(selectedDays);
  const dates: Date[] = [];
  const d = new Date(anchor);
  // If anchor day itself is not selected, still start searching from anchor
  for (let safety = 0; dates.length < count && safety < 400; safety++) {
    if (set.has(weekdayMon(d))) dates.push(new Date(d));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

/** Compute N previous selected-weekday dates ending before `anchor` (reverse).
 *  In single-day mode (count <= 1) the weekday filter is neutralized (see
 *  computeRollingDates) so prev-navigation steps to the actual previous day. */
export function computeRollingDatesBefore(anchor: Date, count: number, selectedDays: number[]): Date[] {
  count = rollingCount(count);
  selectedDays = rollingDays(selectedDays);
  if (selectedDays.length === 0) return [];
  const set = count <= 1 ? new Set([0, 1, 2, 3, 4, 5, 6]) : new Set(selectedDays);
  const dates: Date[] = [];
  const d = new Date(anchor);
  d.setDate(d.getDate() - 1); // start before anchor
  for (let safety = 0; dates.length < count && safety < 400; safety++) {
    if (set.has(weekdayMon(d))) dates.push(new Date(d));
    d.setDate(d.getDate() - 1);
  }
  return dates.reverse();
}

// ── Year picker (month view) — virtualized grid bounds (309c) ───────────────
// The picker spans the full Gregorian range. Rendering all ~9999 buttons froze
// the UI, so only the rows inside the scroll window are built. The math below
// is pure so the bounds are unit-tested instead of audit-found.

export const YEAR_PICKER_START = 1;
export const YEAR_PICKER_END = 9999;
export const YEAR_PICKER_COLS = 4;
/** Button height (44px touch target) + row gap (gap-1.5 = 6px). */
export const YEAR_PICKER_ROW_H = 50;
/** Extra rows rendered above/below the viewport (scroll buffer). */
export const YEAR_PICKER_OVERSCAN = 4;

/** Total number of grid rows across the full year range. */
export const YEAR_PICKER_TOTAL_ROWS = Math.ceil(
  (YEAR_PICKER_END - YEAR_PICKER_START + 1) / YEAR_PICKER_COLS,
);
/** Full scroll height of the year grid in px (spacer height). */
export const YEAR_PICKER_TOTAL_HEIGHT = YEAR_PICKER_TOTAL_ROWS * YEAR_PICKER_ROW_H;

/**
 * scrollTop that centers `year`'s row in a viewport of height `viewportH`.
 * Never negative (top of the list clamps to 0).
 */
export function yearPickerScrollTop(year: number, viewportH: number): number {
  const selectedRow = Math.floor((year - YEAR_PICKER_START) / YEAR_PICKER_COLS);
  const target = selectedRow * YEAR_PICKER_ROW_H - viewportH / 2 + YEAR_PICKER_ROW_H / 2;
  return Math.max(0, target);
}

/** First/last grid row visible for a given scroll position (incl. overscan),
 *  clamped to [0, YEAR_PICKER_TOTAL_ROWS - 1]. */
export function visibleYearRange(scrollTop: number, viewportH: number): { firstRow: number; lastRow: number } {
  const firstRow = Math.max(0, Math.floor(scrollTop / YEAR_PICKER_ROW_H) - YEAR_PICKER_OVERSCAN);
  const lastRow = Math.min(
    YEAR_PICKER_TOTAL_ROWS - 1,
    Math.ceil((scrollTop + viewportH) / YEAR_PICKER_ROW_H) + YEAR_PICKER_OVERSCAN,
  );
  return { firstRow, lastRow };
}

/** The year numbers contained in rows [firstRow, lastRow], clamped to
 *  [YEAR_PICKER_START, YEAR_PICKER_END]. */
export function yearsForRows(firstRow: number, lastRow: number): number[] {
  const out: number[] = [];
  for (let r = firstRow; r <= lastRow; r++) {
    for (let c = 0; c < YEAR_PICKER_COLS; c++) {
      const y = YEAR_PICKER_START + r * YEAR_PICKER_COLS + c;
      if (y > YEAR_PICKER_END) break;
      out.push(y);
    }
  }
  return out;
}

/** The years to render for a given scroll position. */
export function visibleYears(scrollTop: number, viewportH: number): number[] {
  const { firstRow, lastRow } = visibleYearRange(scrollTop, viewportH);
  return yearsForRows(firstRow, lastRow);
}
