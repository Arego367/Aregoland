/**
 * Eigener .ics-Zerleger (Aufgabe 992c) — RFC 5545
 *
 * Zerlegt eine iCalendar-Datei in ihre Termine. Ersetzt die frühere
 * Fremd-Bibliothek `ical.js`; die Zuordnung auf unser Termin-Modell macht wie
 * bisher `ics-import.ts`.
 *
 * Nachgebaut ist NUR, was der Kalender wirklich auswertet: `VEVENT` mit
 * `DTSTART`, `DTEND`/`DURATION`, `UID`, `SUMMARY`, `DESCRIPTION`, `LOCATION`,
 * `RRULE`, `EXDATE`, `RECURRENCE-ID` (geänderter Einzeltermin einer Serie) und
 * `STATUS` (abgesagt). Alles andere (Aufgaben, Journale, Alarme, Freibusy,
 * Zeitzonen-Definitionen) wird überlesen — was der Kalender nicht anzeigt, muss
 * auch nicht gelesen werden.
 *
 * ZEITZONEN: `TZID` wird bewusst ignoriert, solche Zeiten gelten als Ortszeit
 * (Wand-Uhr-Werte, so wie sie in der Datei stehen). Das ist genau das Verhalten
 * von vorher — die frühere Fassung hat es auch so gemacht und im Kopf vermerkt.
 * Eine UTC-Zeit (`…Z`) dagegen ist eindeutig und wird in die Ortszeit dieses
 * Geräts umgerechnet (Audit 2912 / 2944b #18) — sonst stünde ein Termin um
 * 08:00Z in Berlin um 08:00 statt um 10:00.
 *
 * IN THE CORE SINCE 4022 (card 5 part 5): reading, limits and conversion live
 * in `core/src/cards/day/ics.rs` (part `ics`); this file only asks it. Only
 * the platform knows the time zone: for a file's UTC times it measures its
 * offsets over exactly the years the file names (`icsZoneTable`) and hands
 * the table in.
 *
 * FREMDE DATEI = UNGEPRÜFTE EINGABE. Eine .ics-Datei kommt von außen (Google,
 * Outlook, Apple, irgendein Server). Darum:
 *  • Der Zerleger wirft nie an einer kaputten Zeile — er überspringt sie.
 *  • Es gibt harte Obergrenzen für Zeilen, Termine und Verschachtelung, damit
 *    keine noch so böse Datei die App zum Stehen bringt.
 *  • Es wird nichts nachgeladen und nichts ausgeführt — reines Textlesen.
 */

import { askDay } from "@/app/lib/day-core";
import { icsZoneTable, type ZoneTable } from "@/app/lib/local-zone";

/** Ein Datum-/Zeit-Wert, wie er in der Datei steht (Wand-Uhr, ohne Zeitzone). */
export type IcsTime = {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** `true` = reines Datum ohne Uhrzeit (Ganztags-Termin). */
  isDate: boolean;
};

export type IcsEvent = {
  uid?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: IcsTime;
  end?: IcsTime;
  /** Roher Wert der Wiederhol-Regel, z.B. `FREQ=WEEKLY;INTERVAL=1`. */
  rrule?: string;
  /** Ausnahme-Termine, als Datums-Werte. */
  exdates: IcsTime[];
  /**
   * `RECURRENCE-ID`: dieser Block ist ein geänderter (oder abgesagter)
   * Einzeltermin der Serie mit derselben UID — der Wert ist das URSPRÜNGLICHE
   * Datum des Vorkommens.
   */
  recurrenceId?: IcsTime;
  /** `STATUS` in Großbuchstaben (`CONFIRMED`, `TENTATIVE`, `CANCELLED`). */
  status?: string;
};

/** Ergebnis von {@link parseIcsFile}: die Termine plus „es waren mehr". */
export type IcsParseResult = {
  events: IcsEvent[];
  /** Die Datei hatte mehr als {@link MAX_EVENTS} Termine — der Rest fehlt. */
  truncated: boolean;
};

/** The most events read per file (`ics.rs` MAX_EVENTS) — the import names it. */
export const MAX_EVENTS = 5_000;

/** This device's time zone where `text` names UTC times. */
export function icsZone(text: unknown): ZoneTable {
  const span = askDay<[number, number] | null>("ics", "instants", { text });
  return span ? icsZoneTable(span[0], span[1]) : [];
}

/**
 * A date or date-time: `20260811`, `20260811T101500` or `20260811T101500Z`.
 * A time with `Z` is UTC and becomes this device's local time; without `Z`
 * (TZID too) it is wall-clock. `null` for anything that does not fit.
 */
export function parseIcsTime(value: string, forceDate = false): IcsTime | null {
  return askDay<IcsTime | null>("ics", "time", { value, forceDate, zone: icsZone(value) });
}

/** A duration (`PT1H30M`, `P2D`, `P1W`) in seconds; `null` when unreadable. */
export function parseIcsDuration(value: string): number | null {
  return askDay<number | null>("ics", "duration", { value });
}

/**
 * All `VEVENT` blocks of an .ics file. Throws only when the text is no
 * iCalendar file at all — the caller then shows its notice.
 */
export function parseIcsEvents(text: string): IcsEvent[] {
  return parseIcsFile(text).events;
}

/**
 * {@link parseIcsEvents} plus whether the file had more than
 * {@link MAX_EVENTS} events — the import says so instead of quietly taking a
 * part.
 */
export function parseIcsFile(text: string): IcsParseResult {
  const out = askDay<IcsParseResult | null>("ics", "file", { text, zone: icsZone(text) });
  if (!out) throw new Error("Keine iCalendar-Datei");
  return out;
}
