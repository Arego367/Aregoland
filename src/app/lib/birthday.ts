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
 *
 * 4458c: the rules run in the core (card 4, part `birthday`,
 * `core/src/cards/people/birthday.rs`, start module) — the parts, the old
 * levels, the units, the ISO date, the shared form, the receive check, which
 * dates exist and the age. This file keeps the platform: the local `Date` of
 * a date the core says exists (the device's zone), the local calendar fields
 * it hands in for the age, and the formatting through `Intl`. Values cross
 * as JSON text (`undefined` as `null`, where the code never told them apart).
 */
import { peopleAsk } from "@/app/lib/core/people-core";

function ask<T>(q: string, args: Record<string, unknown> = {}): T {
  return peopleAsk<T>("birthday", { q, ...args });
}

/** An answer that is an object crosses as JSON text, in the order the code built it. */
function askText<T>(q: string, args: Record<string, unknown> = {}): T {
  return JSON.parse(ask<string>(q, args)) as T;
}

/** A value as it crosses: JSON text, `undefined` as `null`. */
function j(v: unknown): string {
  return JSON.stringify(v === undefined ? null : v) ?? "null";
}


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
 * Reihenfolge. Die Liste des Kerns (`birthday.rs` `AGE_UNITS`); die Vektoren
 * halten beide gleich.
 */
export const AGE_UNITS: readonly AgeUnit[] = ['years', 'months', 'days', 'hours', 'minutes', 'seconds'];

/** Alle Teile an — Voreinstellung und Übersetzung der alten Stufe `full`. */
export const ALL_BIRTHDAY_PARTS: BirthdayParts = { day: true, month: true, year: true };

/**
 * Liest die Teil-Auswahl aus einem gespeicherten oder von einem eigenen Gerät
 * empfangenen Profil: neue freie Auswahl, alte `birthdayPrecision` (wird
 * übersetzt) oder gar nichts (alle Teile an). Im Kern.
 */
export function readBirthdayParts(profile: Record<string, unknown> | null | undefined): BirthdayParts {
  return ask<BirthdayParts>("parts", { parts: j(profile?.birthdayParts), precision: j(profile?.birthdayPrecision) });
}

/**
 * Die alte feste Stufe, die zu dieser Teil-Auswahl passt — für eigene Geräte,
 * die die freie Auswahl noch nicht kennen (`own-profile-sync`). Höchstens die
 * freigegebenen Teile, davon möglichst viele; `none`, wo keine Stufe passt.
 */
export function legacyPrecisionFor(parts: BirthdayParts): string {
  return ask<string>("legacy", { parts: j(parts) });
}

/**
 * Liest die Alters-Einheiten aus einem gespeicherten oder empfangenen Profil.
 * Ohne Eintrag gelten alle; eine leere Liste ist eine echte Wahl.
 */
export function readAgeUnits(profile: Record<string, unknown> | null | undefined): AgeUnit[] {
  return ask<AgeUnit[]>("units", { raw: j(profile?.birthdayAgeUnits) });
}

/** Reduzierte Geburtstags-Form, die an Kontakte geteilt wird. */
export interface SharedBirthday {
  year?: number;
  month?: number; // 1–12
  day?: number;   // 1–31
  /**
   * Welche Alters-Einheiten der Absender freigegeben hat. Nur gesetzt, wenn
   * überhaupt ein Alter berechenbar ist (volles Datum). Fehlt das Feld, zeigt
   * der Empfänger alle Einheiten.
   */
  ageUnits?: AgeUnit[];
}

/** Zerlegt ein ISO-Datum `YYYY-MM-DD` in Teile; `null` bei ungültigem Wert. */
export function parseBirthday(iso: string): { year: number; month: number; day: number } | null {
  return askText<{ year: number; month: number; day: number } | null>("parse", { iso: j(iso) });
}

/**
 * Baut die zu teilende Form aus dem lokalen ISO-Geburtstag + den beiden
 * Auswahlen; abgewählte Teile gehen gar nicht erst auf die Reise. `null` bei
 * ungültigem Datum oder ohne freigegebenen Teil (Withdraw-Flow).
 */
export function reduceBirthday(iso: string, parts: BirthdayParts, ageUnits: AgeUnit[]): SharedBirthday | null {
  return askText<SharedBirthday | null>("reduce", { iso: j(iso), parts: j(parts), units: j(ageUnits) });
}

/** True, wenn aus der geteilten Form ein Alter berechenbar ist (volles Datum). */
export function hasAge(sb: SharedBirthday): boolean {
  return ask<boolean>("hasAge", { sb: j(sb) });
}

/**
 * True, wenn die Teil-Auswahl ein Alter überhaupt zulässt — sonst sperrt die
 * Oberfläche die Einheiten-Auswahl sichtbar.
 */
export function partsAllowAge(parts: BirthdayParts): boolean {
  return ask<boolean>("allowAge", { parts: j(parts) });
}

/** Die anzuzeigenden Einheiten einer geteilten Form, in fester Reihenfolge (ohne Auswahl: alle). */
export function visibleAgeUnits(sb: SharedBirthday): AgeUnit[] {
  return ask<AgeUnit[]>("visible", { sb: j(sb) });
}

/**
 * Prüft eine von außen empfangene Geburtstags-Form: ganze Zahlen im Bereich,
 * Einheiten nur neben vollem Datum. `null`, wenn nichts Brauchbares bleibt.
 */
export function sanitizeSharedBirthday(value: unknown): SharedBirthday | null {
  return askText<SharedBirthday | null>("sanitize", { value: j(value) });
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
 * 2943: Ein lokales Datum, das es WIRKLICH gibt — oder `null`. Ob es den Tag
 * gibt, sagt der Kern; das `Date` in der Zone des Geräts baut diese Seite.
 */
function calendarDate(year: number, month: number, day: number): Date | null {
  if (!ask<boolean>("valid", { year: j(year), month: j(month), day: j(day) })) return null;
  const d = new Date(2000, 0, 1);
  d.setFullYear(year, month - 1, day);
  return d;
}

/**
 * Alter zum Zeitpunkt `nowMs` in mehreren Einheiten; `null` vor der Geburt
 * (Tippfehler). Die Kalender-Felder der beiden Zeitpunkte in der Zone des
 * Geräts gibt diese Seite dem Kern mit.
 */
export function computeAge(birthMs: number, nowMs: number): AgeParts | null {
  const birth = new Date(birthMs);
  const now = new Date(nowMs);
  return askText<AgeParts | null>("age", {
    diff: nowMs - birthMs,
    birth: [birth.getFullYear(), birth.getMonth(), birth.getDate()],
    now: [now.getFullYear(), now.getMonth(), now.getDate()],
  });
}

/** Volles Datum, lokalisiert (z.B. „15. März 1985"). Leer bei Teil-Datum. */
export function formatBirthdayFull(sb: SharedBirthday, locale: string): string {
  const d = sharedBirthdayDate(sb);
  return d ? d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}

/**
 * Teil-Datum, lokalisiert: „15. März", „März", „1985", „März 1985", „1985
 * (Tag: 15)". Das Zusammensetzen übernimmt `Intl`; ohne geteiltes Jahr ist
 * die Basis ein Schaltjahr, damit der 29.02. nicht verrutscht. Nur der Tag
 * bekommt einen Punkt (ein nacktes „15" läse sich als Alter). Gibt es den
 * Tag nicht (Kern), steht nichts da statt etwas Falschem.
 */
export function formatBirthdayFragment(sb: SharedBirthday, locale: string): string {
  const hasMonth = sb.month != null, hasDay = sb.day != null, hasYear = sb.year != null;
  if (!hasMonth && !hasDay && !hasYear) return '';
  if (hasDay && !hasMonth && !hasYear) return `${sb.day}.`;

  const opts: Intl.DateTimeFormatOptions = {};
  if (hasDay) opts.day = 'numeric';
  if (hasMonth) opts.month = 'long';
  if (hasYear) opts.year = 'numeric';
  const d = calendarDate(sb.year ?? 2000, sb.month ?? 1, sb.day ?? 1);
  return d ? d.toLocaleDateString(locale, opts) : '';
}
