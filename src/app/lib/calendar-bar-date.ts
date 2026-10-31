/**
 * The short dates of the Alltag bar (4111, card 5.3): no weekday, the locale's
 * own numeric form. Tag „30.10.", Woche the span of the shown days
 * „30.10.–01.11." (the bar falls back to the first day alone when the span
 * does not fit the row), Monat „Okt. 26". One place for the bar and for the
 * test-device scenario `calendar.bar` that reads them.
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
