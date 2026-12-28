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

/** The most events read per file (`ics.rs` MAX_EVENTS) — the import names it. */
export const MAX_EVENTS = 5_000;

/** This device's time zone where `text` names UTC times. */
export function icsZone(text: unknown): ZoneTable {
  const span = askDay<[number, number] | null>("ics", "instants", { text });
  return span ? icsZoneTable(span[0], span[1]) : [];
}

