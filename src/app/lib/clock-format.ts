/**
 * A value a person reads, written out in the APP language (`0 App Module.md`
 * 0.1.84) — and the machine form a stored stamp takes instead.
 *
 * Every site that writes a time or a date for a person goes through
 * {@link appLocale}: `[]`, `undefined` and a hard-wired `"de-DE"` hand the
 * spelling to the device (or to nobody), and the app then writes „11:50 PM"
 * under a German interface (2820).
 *
 * A stamp that is STORED (a chat message's `timestamp`, a chat row's `time`)
 * is written by {@link clockStamp} as `HH:MM`, twenty-four hours, no locale —
 * the reader of the store is not a person. It becomes a person's value only at
 * the display, through {@link formatClockStamp}. That way a change of the app
 * language reaches old messages too, not only the ones written after it.
 */
import i18n, { UNCHOSEN_LANGUAGE, deviceLanguage } from "@/i18n/i18n";

/**
 * The locale `Intl` gets. Before the first choice the app stands on the
 * first-start vocabulary, which is written in the device's language — so that
 * is the language its values follow too (and `"boot"` is no locale `Intl`
 * accepts: it throws).
 */
export function appLocale(): string {
  const lng = i18n.language;
  if (!lng || lng === UNCHOSEN_LANGUAGE) return deviceLanguage();
  return lng;
}

const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

const pad = (n: number): string => String(n).padStart(2, "0");

/** Machine form of a wall-clock time: `HH:MM`, twenty-four hours. For storing. */
export function clockStamp(at: Date | number = new Date()): string {
  const d = at instanceof Date ? at : new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Hours and minutes of an instant, written in the app language. */
export function formatClock(at: Date | number | string): string {
  const d = at instanceof Date ? at : new Date(at);
  return d.toLocaleTimeString(appLocale(), CLOCK);
}

const PM = /\b(p\.?\s?m\.?)|오후|下午|午後/i;
const AM = /\b(a\.?\s?m\.?)|오전|上午|午前/i;

/**
 * Reads a stored clock stamp back into hours and minutes. Besides the machine
 * form this also reads what stamps used to be before 2820: the device's
 * spelling at the moment of writing („11:50 PM", „23:50", „23.50",
 * „오후 11:50"). `null` when it cannot be read.
 */
export function parseClockStamp(stamp: string): { h: number; m: number } | null {
  const hit = /(\d{1,2})[:.](\d{2})/.exec(stamp);
  if (!hit) return null;
  let h = Number(hit[1]);
  const m = Number(hit[2]);
  if (m > 59) return null;
  if (PM.test(stamp)) {
    if (h < 1 || h > 12) return null;
    if (h !== 12) h += 12;
  } else if (AM.test(stamp)) {
    if (h < 1 || h > 12) return null;
    if (h === 12) h = 0;
  } else if (h > 23) {
    return null;
  }
  return { h, m };
}

/**
 * A stored clock stamp, written in the app language. A stamp that cannot be
 * read (another script's digits, an empty field) stands as it was stored —
 * it is still the best the store knows.
 */
export function formatClockStamp(stamp: string | undefined | null): string {
  if (!stamp) return "";
  const t = parseClockStamp(stamp);
  if (!t) return stamp;
  const d = new Date(2000, 0, 1, t.h, t.m);
  return d.toLocaleTimeString(appLocale(), CLOCK);
}

/** A date, written in the app language. */
export function formatDate(at: Date | number | string, options?: Intl.DateTimeFormatOptions): string {
  const d = at instanceof Date ? at : new Date(at);
  return d.toLocaleDateString(appLocale(), options);
}

/** Date and time, written in the app language. */
export function formatDateTime(at: Date | number | string, options?: Intl.DateTimeFormatOptions): string {
  const d = at instanceof Date ? at : new Date(at);
  return d.toLocaleString(appLocale(), options);
}

/** A reading with a fixed number of decimals, written in the app language („1,5" in German). */
export function formatDecimal(value: number, digits: number, locale: string = appLocale()): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false,
  }).format(value);
}
