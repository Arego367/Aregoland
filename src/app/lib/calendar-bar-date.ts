/**
 * The dates of the Alltag bar (card 5.3). Since 4927 the date grows with the
 * room: the bar shows the longest rung of a ladder that fits wholly in its row
 * (`barLadder`, longest first: with the ‹ › arrows first since 4927o, then
 * without); the short numeric forms of 4111 are the last steps. Every step is the language's own date form (`Intl.DateTimeFormat`,
 * never a hand-made pattern). One place for the bar and for the test-device
 * scenario `calendar.bar` that reads them.
 */

/** „30.10." — day and month, two digits each, in the locale's order. */
export function barDay(lang: string, d: Date): string {
  return new Intl.DateTimeFormat(lang, { day: '2-digit', month: '2-digit' }).format(d);
}

/** „Okt. 26" — the short month and a two-digit year. */
export function barMonth(lang: string, d: Date): string {
  return d.toLocaleDateString(lang, { month: 'short', year: '2-digit' });
}

/**
 * The week's first day and its span: `span` is „30.10.–01.11.", or the first
 * day alone when only one day is shown. Without shown days it is today.
 */
export function barWeek(lang: string, shown: readonly Date[]): { first: string; span: string } {
  const first = barDay(lang, shown[0] ?? new Date());
  const last = barDay(lang, shown[shown.length - 1] ?? shown[0] ?? new Date());
  return { first, span: first === last ? first : `${first}–${last}` };
}

/**
 * The growth steps of a day (4927, Aras Q795 „mit Punkt"), longest first:
 * „Mittwoch, 18. November 2026" · „Mi., 18. November 2026" · „18. November
 * 2026" · „18. November 26" · „18. Nov. 26" · „18. Nov.".
 */
const DAY_STEPS: readonly Intl.DateTimeFormatOptions[] = [
  { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
  { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' },
  { day: 'numeric', month: 'long', year: 'numeric' },
  { day: 'numeric', month: 'long', year: '2-digit' },
  { day: 'numeric', month: 'short', year: '2-digit' },
  { day: 'numeric', month: 'short' },
];

/** The growth steps of a month: „November 2026" · „November 26" · „Nov. 26". */
const MONTH_STEPS: readonly Intl.DateTimeFormatOptions[] = [
  { month: 'long', year: 'numeric' },
  { month: 'long', year: '2-digit' },
  { month: 'short', year: '2-digit' },
];

/** Steps that look the same count once (Arabic has no short weekday, …). */
function once(steps: readonly string[]): string[] {
  return [...new Set(steps.filter((s) => s.length > 0))];
}

/** A range in the language's form; a runtime without `formatRange` joins the two ends. */
function range(fmt: Intl.DateTimeFormat, a: Date, b: Date): string {
  if (typeof fmt.formatRange === 'function') return fmt.formatRange(a, b);
  const x = fmt.format(a);
  const y = fmt.format(b);
  return x === y ? x : `${x} – ${y}`;
}

/** Tag: every growth step (no fallback). */
function dayGrowth(lang: string, d: Date): string[] {
  return DAY_STEPS.map((o) => new Intl.DateTimeFormat(lang, o).format(d));
}

/** Tag: every day step, then today's numeric „18.11.". */
export function barDaySteps(lang: string, d: Date): string[] {
  return once([...dayGrowth(lang, d), barDay(lang, d)]);
}

/** Woche: the shown span in every day step (`formatRange`); one shown day is the day's steps. */
function weekGrowth(lang: string, shown: readonly Date[]): string[] {
  const a = shown[0] ?? new Date();
  const b = shown[shown.length - 1] ?? a;
  if (a.toDateString() === b.toDateString()) return dayGrowth(lang, a);
  return DAY_STEPS.map((o) => range(new Intl.DateTimeFormat(lang, o), a, b));
}

/**
 * Woche: the shown span in every day step (`formatRange`), then today's
 * numeric span; when no span fits, the first day alone („18. Nov."), and last
 * its numeric form. One shown day is the day ladder.
 */
export function barWeekSteps(lang: string, shown: readonly Date[]): string[] {
  const a = shown[0] ?? new Date();
  const b = shown[shown.length - 1] ?? a;
  if (a.toDateString() === b.toDateString()) return barDaySteps(lang, a);
  const { first, span } = barWeek(lang, shown);
  const firstShort = new Intl.DateTimeFormat(lang, DAY_STEPS[DAY_STEPS.length - 1]).format(a);
  return once([...weekGrowth(lang, shown), span, firstShort, first]);
}

/** Monat: every growth step. */
function monthGrowth(lang: string, d: Date): string[] {
  return MONTH_STEPS.map((o) => new Intl.DateTimeFormat(lang, o).format(d));
}

/** Monat: every month step, then today's „Nov. 26". */
export function barMonthSteps(lang: string, d: Date): string[] {
  return once([...monthGrowth(lang, d), barMonth(lang, d)]);
}

type BarAt = { day: Date; shown: readonly Date[]; month: Date };

/**
 * The bar's dates for a view, longest first — the 4927l ladder without the
 * arrows: growth steps, then the fallbacks (Woche first day, numeric form).
 */
export function barSteps(lang: string, view: 'day' | 'week' | 'month', at: BarAt): string[] {
  if (view === 'month') return barMonthSteps(lang, at.month);
  if (view === 'week') return barWeekSteps(lang, at.shown);
  return barDaySteps(lang, at.day);
}

/** One rung of the bar: a date, with or without the ‹ › arrows beside it. */
export type BarStep = { label: string; arrows: boolean };

/**
 * The whole ladder of the bar (4927o, Aras Q805 „Pfeile, wo sie passen"),
 * longest first: the ‹ › arrows with every growth step of the date, then all
 * of `barSteps` without arrows (growth steps, then the fallbacks). The bar
 * shows the first rung that fits wholly in its row, else the last.
 */
export function barLadder(lang: string, view: 'day' | 'week' | 'month', at: BarAt): BarStep[] {
  const growth = once(
    view === 'month' ? monthGrowth(lang, at.month)
    : view === 'week' ? weekGrowth(lang, at.shown)
    : dayGrowth(lang, at.day),
  );
  return [
    ...growth.map((label) => ({ label, arrows: true })),
    ...barSteps(lang, view, at).map((label) => ({ label, arrows: false })),
  ];
}
