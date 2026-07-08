/**
 * Geburtstag im Profil (Support #74).
 *
 * Reine Rechen-/Formathelfer — kein State, kein I/O. Der Geburtstag liegt lokal
 * als ISO-Datum (`YYYY-MM-DD`) im eigenen Profil. Beim Teilen an Kontakte reist
 * NUR die per Sichtbarkeit + Genauigkeit reduzierte Form (`SharedBirthday`):
 * ohne Jahr kann der Empfänger kein Alter berechnen, nur Monat/Tag zeigen. So
 * verlässt das Jahr das Gerät gar nicht erst, wenn es verborgen bleiben soll
 * (Daten-Sparsamkeit statt „alles senden, Empfänger blendet aus").
 */

/** Wer darf die Info sehen. `none` = nichts wird geteilt (Withdraw-Flow). */
export type BirthdayVisibility = 'public' | 'contacts' | 'none';

/**
 * Wie genau der Geburtstag gezeigt wird:
 * - `full` — volles Datum inkl. Jahr → Empfänger sieht Alter (+ Spielerei).
 * - `monthday` — nur Tag und Monat, ohne Jahr → kein Alter.
 * - `month` — nur Monat.
 * - `day` — nur Tag.
 */
export type BirthdayPrecision = 'full' | 'monthday' | 'month' | 'day';

/** Reduzierte Geburtstags-Form, die an Kontakte geteilt wird. */
export interface SharedBirthday {
  year?: number;
  month?: number; // 1–12
  day?: number;   // 1–31
}

/** Zerlegt ein ISO-Datum `YYYY-MM-DD` in Teile; `null` bei ungültigem Wert. */
export function parseBirthday(iso: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * Baut die zu teilende Form aus dem lokalen ISO-Geburtstag + gewählter
 * Genauigkeit. Ohne `full` bleibt das Jahr weg — es wird nicht mitgesendet.
 */
export function reduceBirthday(iso: string, precision: BirthdayPrecision): SharedBirthday | null {
  const p = parseBirthday(iso);
  if (!p) return null;
  switch (precision) {
    case 'full': return { year: p.year, month: p.month, day: p.day };
    case 'monthday': return { month: p.month, day: p.day };
    case 'month': return { month: p.month };
    case 'day': return { day: p.day };
  }
}

/** True, wenn aus der geteilten Form ein Alter berechenbar ist (volles Datum). */
export function hasAge(sb: SharedBirthday): boolean {
  return sb.year != null && sb.month != null && sb.day != null;
}

/** Lokales Date-Objekt aus einer vollständigen geteilten Form; sonst `null`. */
export function sharedBirthdayDate(sb: SharedBirthday): Date | null {
  if (!hasAge(sb)) return null;
  return new Date(sb.year!, sb.month! - 1, sb.day!);
}

export interface AgeParts {
  years: number;
  totalMonths: number;
  totalDays: number;
  totalHours: number;
  totalMinutes: number;
  totalSeconds: number;
}

/**
 * Alter zum Zeitpunkt `nowMs` in mehreren Einheiten. `null`, wenn der Geburtstag
 * in der Zukunft liegt (Tippfehler). `years`/`totalMonths` sind echte
 * Kalender-Werte; die Total-Sekunden/-Minuten/-Stunden/-Tage sind die
 * „Spielerei" (z.B. 6783 Tage alt).
 */
export function computeAge(birthMs: number, nowMs: number): AgeParts | null {
  const diff = nowMs - birthMs;
  if (diff < 0) return null;
  const totalSeconds = Math.floor(diff / 1000);
  const totalMinutes = Math.floor(totalSeconds / 60);
  const totalHours = Math.floor(totalMinutes / 60);
  const totalDays = Math.floor(totalHours / 24);
  const birth = new Date(birthMs);
  const now = new Date(nowMs);
  let years = now.getFullYear() - birth.getFullYear();
  const monthDelta = now.getMonth() - birth.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getDate() < birth.getDate())) years--;
  let totalMonths = years * 12 + ((monthDelta + 12) % 12);
  if (now.getDate() < birth.getDate()) totalMonths--;
  return { years, totalMonths, totalDays, totalHours, totalMinutes, totalSeconds };
}

/** Volles Datum, lokalisiert (z.B. „15. März 1985"). Leer bei Teil-Datum. */
export function formatBirthdayFull(sb: SharedBirthday, locale: string): string {
  const d = sharedBirthdayDate(sb);
  return d ? d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}

/**
 * Teil-Datum ohne Jahr, lokalisiert: Monat+Tag → „15. März", nur Monat →
 * „März", nur Tag → „15.". Nutzt ein Schaltjahr als Basis, damit der 29.02.
 * nicht verrutscht.
 */
export function formatBirthdayFragment(sb: SharedBirthday, locale: string): string {
  const hasMonth = sb.month != null, hasDay = sb.day != null;
  const d = new Date(2000, (sb.month ?? 1) - 1, sb.day ?? 1);
  if (hasMonth && hasDay) return d.toLocaleDateString(locale, { day: 'numeric', month: 'long' });
  if (hasMonth) return d.toLocaleDateString(locale, { month: 'long' });
  if (hasDay) return `${sb.day}.`;
  return '';
}
