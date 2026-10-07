/**
 * Geburtstag im Profil (Support #74, freie Auswahl seit Support #87).
 *
 * Reine Rechen-/Formathelfer — kein State, kein I/O. Der Geburtstag liegt lokal
 * als ISO-Datum (`YYYY-MM-DD`) im eigenen Profil. Beim Teilen an Kontakte reist
 * NUR die reduzierte Form (`SharedBirthday`): ist das Jahr abgewählt, verlässt
 * es das Gerät gar nicht erst und der Empfänger kann kein Alter berechnen
 * (Daten-Sparsamkeit statt „alles senden, Empfänger blendet aus").
 *
 * Zwei voneinander unabhängige Auswahlen:
 *   • `BirthdayParts` — Tag / Monat / Jahr, jede Kombination erlaubt. Nichts an
 *     = nichts teilen (wie Sichtbarkeit `none`).
 *   • `AgeUnit[]` — welche Einheiten des Alters der Empfänger zeigt.
 *
 * Die Teil-Auswahl reist NICHT als eigenes Feld mit: `SharedBirthday` ist
 * selbstbeschreibend — was drin steht, ist freigegeben. Ein zusätzliches
 * `{year:false}` wäre doppelt gemoppelt und könnte dem Inhalt widersprechen.
 * Die Einheiten-Auswahl reist mit, weil der Empfänger sie sonst nicht kennt.
 */

/** Wer darf die Info sehen. `none` = nichts wird geteilt (Withdraw-Flow). */
export type BirthdayVisibility = 'public' | 'contacts' | 'none';

/**
 * Welche Teile des Datums geteilt werden — drei unabhängige Schalter, jede
 * Kombination erlaubt. Ohne Jahr gibt es kein Alter (siehe {@link hasAge}).
 */
export interface BirthdayParts {
  day: boolean;
  month: boolean;
  year: boolean;
}

/** Eine Einheit, in der das Alter gezeigt werden kann. */
export type AgeUnit = 'years' | 'months' | 'days' | 'hours' | 'minutes' | 'seconds';

/**
 * Anzeige-Reihenfolge der Einheiten — grob nach fein. Fest verdrahtet: ein
 * Absender bestimmt WELCHE Einheiten der Empfänger sieht, nicht in welcher
 * Reihenfolge. Zugleich die Liste der gültigen Werte (Prüfung beim Empfang).
 */
export const AGE_UNITS: readonly AgeUnit[] = ['years', 'months', 'days', 'hours', 'minutes', 'seconds'];

/** Alle Teile an — Voreinstellung und Übersetzung der alten Stufe `full`. */
export const ALL_BIRTHDAY_PARTS: BirthdayParts = { day: true, month: true, year: true };

/**
 * Die abgelösten festen Stufen (`full`/`monthday`/`month`/`day`) als
 * Übersetzungs-Tabelle. Gespeicherte Profile tragen den alten Wert, bis sie
 * einmal neu gespeichert werden — ohne diese Tabelle verlöre jeder seine
 * Einstellung und teilte plötzlich mehr oder weniger als gewollt.
 */
const LEGACY_PRECISION_PARTS: Record<string, BirthdayParts> = {
  full: { day: true, month: true, year: true },
  monthday: { day: true, month: true, year: false },
  month: { day: false, month: true, year: false },
  day: { day: true, month: false, year: false },
  // Keine echte alte Stufe, sondern der Wert, den `legacyPrecisionFor` für
  // Kombinationen schickt, die keine alte Stufe abbilden kann. Muss hier
  // stehen, weil ein altes Gerät ihn unverändert zurückschickt: ohne Eintrag
  // liefe er in die Voreinstellung „alles an" und das Jahr ginge doch raus.
  // Ein Rundlauf über ein altes Gerät kostet so die Einstellung, teilt aber
  // nichts — die sichere Richtung.
  none: { day: false, month: false, year: false },
};

/**
 * Liest die Teil-Auswahl aus einem gespeicherten oder von einem eigenen Gerät
 * empfangenen Profil. Der eine Ort, an dem die drei möglichen Stände
 * zusammenlaufen: neue freie Auswahl, alte `birthdayPrecision` (wird übersetzt)
 * oder gar nichts (alle Teile an — die frühere Voreinstellung `full`).
 */
export function readBirthdayParts(profile: Record<string, unknown> | null | undefined): BirthdayParts {
  const raw = profile?.birthdayParts;
  if (raw && typeof raw === 'object') {
    const p = raw as Record<string, unknown>;
    return { day: p.day === true, month: p.month === true, year: p.year === true };
  }
  const legacy = profile?.birthdayPrecision;
  if (typeof legacy === 'string' && legacy in LEGACY_PRECISION_PARTS) return { ...LEGACY_PRECISION_PARTS[legacy] };
  return { ...ALL_BIRTHDAY_PARTS };
}

/**
 * Die alte feste Stufe, die zu dieser Teil-Auswahl passt — für eigene Geräte,
 * die die freie Auswahl noch nicht kennen (`own-profile-sync` schickt das Profil
 * an alle Geräte desselben Menschen, auch an eine ältere App).
 *
 * Gewählt wird die Stufe, die höchstens die freigegebenen Teile zeigt und davon
 * möglichst viele. So zeigt ein altes Gerät nie etwas, das hier abgewählt wurde
 * — im Zweifel lieber zu wenig.
 *
 * Zwei Kombinationen kann keine alte Stufe abbilden (nur Jahr; gar nichts).
 * Dafür kommt `none` zurück: diesen Wert kennt die alte Fassung nicht, ihr
 * `reduceBirthday` fällt durch den `switch` und gibt `undefined` — sie teilt den
 * Geburtstag dann gar nicht (nachgeprüft gegen die 0.0.30-Fassung). Ohne diese
 * Rückübersetzung fiele das alte Gerät auf seine Voreinstellung `full` zurück
 * und teilte das Jahr, das der Nutzer verborgen hat.
 */
export function legacyPrecisionFor(parts: BirthdayParts): string {
  let best = 'none';
  let bestCount = -1;
  for (const [name, fields] of Object.entries(LEGACY_PRECISION_PARTS)) {
    const fits = (!fields.day || parts.day) && (!fields.month || parts.month) && (!fields.year || parts.year);
    if (!fits) continue;
    const count = Number(fields.day) + Number(fields.month) + Number(fields.year);
    if (count > bestCount) { best = name; bestCount = count; }
  }
  return best;
}

/**
 * Liest die Alters-Einheiten aus einem gespeicherten oder empfangenen Profil.
 * Ohne Eintrag gelten alle — genau das haben Profile vor dieser Auswahl
 * gezeigt. Eine leere Liste ist dagegen eine echte Wahl: Datum ohne Alter.
 */
export function readAgeUnits(profile: Record<string, unknown> | null | undefined): AgeUnit[] {
  const raw = profile?.birthdayAgeUnits;
  if (!Array.isArray(raw)) return [...AGE_UNITS];
  return AGE_UNITS.filter((u) => raw.includes(u));
}

/** Reduzierte Geburtstags-Form, die an Kontakte geteilt wird. */
export interface SharedBirthday {
  year?: number;
  month?: number; // 1–12
  day?: number;   // 1–31
  /**
   * Welche Alters-Einheiten der Absender freigegeben hat. Nur gesetzt, wenn
   * überhaupt ein Alter berechenbar ist (volles Datum). Fehlt das Feld, zeigt
   * der Empfänger alle Einheiten — so sehen Sendungen von Geräten ohne diese
   * Auswahl unverändert aus.
   */
  ageUnits?: AgeUnit[];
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
 * Baut die zu teilende Form aus dem lokalen ISO-Geburtstag + den beiden
 * Auswahlen. Abgewählte Teile werden hier gestrichen — sie gehen gar nicht erst
 * auf die Reise. `null`, wenn das Datum ungültig ist ODER kein einziger Teil
 * freigegeben ist: dann fehlt das Feld im Snapshot und verschwindet beim
 * Empfänger von selbst (Withdraw-Flow, wie Sichtbarkeit `none`).
 */
export function reduceBirthday(iso: string, parts: BirthdayParts, ageUnits: AgeUnit[]): SharedBirthday | null {
  const p = parseBirthday(iso);
  if (!p) return null;
  const out: SharedBirthday = {};
  if (parts.year) out.year = p.year;
  if (parts.month) out.month = p.month;
  if (parts.day) out.day = p.day;
  if (out.year == null && out.month == null && out.day == null) return null;
  // Ohne volles Datum ist kein Alter berechenbar — dann ist die Einheiten-Wahl
  // gegenstandslos und reist nicht mit. Reihenfolge kommt aus AGE_UNITS, nicht
  // aus der Aufrufer-Liste.
  if (hasAge(out)) out.ageUnits = AGE_UNITS.filter((u) => ageUnits.includes(u));
  return out;
}

/** True, wenn aus der geteilten Form ein Alter berechenbar ist (volles Datum). */
export function hasAge(sb: SharedBirthday): boolean {
  return sb.year != null && sb.month != null && sb.day != null;
}

/**
 * True, wenn die Teil-Auswahl ein Alter überhaupt zulässt. Fehlt ein Teil, ist
 * das Alter nicht berechenbar und die Einheiten-Auswahl gegenstandslos — die
 * Oberfläche sperrt sie dann sichtbar, statt sie wirkungslos anzubieten.
 */
export function partsAllowAge(parts: BirthdayParts): boolean {
  return parts.day && parts.month && parts.year;
}

/**
 * Die anzuzeigenden Einheiten einer geteilten Form, in fester Reihenfolge.
 * Fehlt `ageUnits` (Absender ohne diese Auswahl), gelten alle — sonst würde ein
 * solcher Geburtstag plötzlich ohne Alter dastehen.
 */
export function visibleAgeUnits(sb: SharedBirthday): AgeUnit[] {
  // `Array.isArray` statt einer bloßen Vorhanden-Prüfung: gespeicherte Stände
  // von vor der Empfangs-Prüfung können hier alles tragen, und auf einer Zahl
  // gäbe `.includes` einen Absturz beim Öffnen des Kontakts.
  if (!Array.isArray(sb.ageUnits)) return [...AGE_UNITS];
  return AGE_UNITS.filter((u) => sb.ageUnits!.includes(u));
}

/**
 * Prüft eine von außen empfangene Geburtstags-Form. Alles, was hier durchgeht,
 * ist gefahrlos formatierbar; alles andere fliegt raus. Ein Peer kann beliebiges
 * JSON schicken — ungeprüft würde etwa `{month: 99}` beim Formatieren still in
 * einen falschen Monat überlaufen und `ageUnits: "x"` das Rendern sprengen.
 * `null`, wenn nichts Brauchbares übrig bleibt.
 */
export function sanitizeSharedBirthday(value: unknown): SharedBirthday | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const int = (x: unknown, min: number, max: number): number | undefined =>
    typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max ? x : undefined;

  const out: SharedBirthday = {};
  const year = int(v.year, 1, 9999);
  const month = int(v.month, 1, 12);
  const day = int(v.day, 1, 31);
  if (year != null) out.year = year;
  if (month != null) out.month = month;
  if (day != null) out.day = day;
  if (out.year == null && out.month == null && out.day == null) return null;

  if (Array.isArray(v.ageUnits) && hasAge(out)) {
    out.ageUnits = AGE_UNITS.filter((u) => (v.ageUnits as unknown[]).includes(u));
  }
  return out;
}

export interface AgeParts {
  years: number;
  totalMonths: number;
  totalDays: number;
  totalHours: number;
  totalMinutes: number;
  totalSeconds: number;
}

/** Lokales Date-Objekt aus einer vollständigen geteilten Form; sonst `null`. */
export function sharedBirthdayDate(sb: SharedBirthday): Date | null {
  if (!hasAge(sb)) return null;
  return calendarDate(sb.year!, sb.month!, sb.day!);
}

/**
 * 2943: Ein lokales Datum, das es WIRKLICH gibt — oder `null`. `new Date(y, …)`
 * macht aus den Jahren 0–99 still 1900–1999, und aus dem 31. Februar den
 * 3. März. Beides wäre ein falsches Alter bzw. ein falscher Tag.
 */
function calendarDate(year: number, month: number, day: number): Date | null {
  const d = new Date(2000, 0, 1);
  d.setFullYear(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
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
 * Teil-Datum, lokalisiert. Seit der freien Auswahl sind alle Kombinationen
 * möglich, auch vorher unerreichbare wie „Monat + Jahr" oder „Tag + Jahr":
 * „15. März", „März", „1985", „März 1985", „1985 (Tag: 15)". Das Zusammensetzen
 * übernimmt `Intl` — es kennt die Muster jeder Sprache, auch für den kuriosen
 * Fall Tag-ohne-Monat. Ohne geteiltes Jahr ist die Basis ein Schaltjahr, damit
 * der 29.02. nicht verrutscht. Das volle Datum bedient {@link formatBirthdayFull}.
 */
export function formatBirthdayFragment(sb: SharedBirthday, locale: string): string {
  const hasMonth = sb.month != null, hasDay = sb.day != null, hasYear = sb.year != null;
  if (!hasMonth && !hasDay && !hasYear) return '';
  // Nur der Tag: `Intl` liefert ein nacktes „15" — das läse sich als Alter.
  // Der Punkt macht daraus eine Tagesangabe.
  if (hasDay && !hasMonth && !hasYear) return `${sb.day}.`;

  const opts: Intl.DateTimeFormatOptions = {};
  if (hasDay) opts.day = 'numeric';
  if (hasMonth) opts.month = 'long';
  if (hasYear) opts.year = 'numeric';
  // 2943: über `calendarDate` — kein 19xx für frühe Jahre, kein 31. Februar,
  // der zum März würde. Gibt es den Tag nicht, steht nichts da statt etwas Falschem.
  const d = calendarDate(sb.year ?? 2000, sb.month ?? 1, sb.day ?? 1);
  return d ? d.toLocaleDateString(locale, opts) : '';
}
