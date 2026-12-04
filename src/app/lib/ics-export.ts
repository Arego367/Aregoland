/**
 * .ics-Datei-Export — generiert RFC-5545 iCalendar-Dateien aus dem persönlichen
 * Kalender (Events, Geburtstage, Zeitblöcke) inkl. Layer-Auswahl und Zeitraum.
 *
 * Designprinzipien:
 *   - Wiederkehrende Events werden als RRULE übernommen, **nicht** expandiert.
 *   - Privacy-Shield-Events (siehe 5.16): SUMMARY/LOCATION/DESCRIPTION werden
 *     weggelassen — der Slot bleibt als „belegt" sichtbar, der Inhalt nicht.
 *   - Zeiten werden als Wand-Uhr-Werte ohne TZID emittiert (Floating Time),
 *     symmetrisch zu unserem .ics-Import (`ics-import.ts`).
 *   - Geburtstage werden als ganztägige VEVENTs mit RRULE:FREQ=YEARLY angelegt.
 *   - Zeitblöcke werden pro `daysOfWeek`-Wochentag als wöchentliches VEVENT mit
 *     RRULE:FREQ=WEEKLY;BYDAY=… angelegt; Ausnahmen werden als EXDATE eingetragen.
 *
 * In the core since 4022 (card 5 part 5, `core/src/cards/day/ics.rs`): the
 * file is written there. This file hands in the sets as lists and the stamp's
 * instant; who stands in a time block's window on a substitute day the core
 * asks part 8 itself (4460ck).
 */

import type {
  CalendarEvent,
  CalendarBirthday,
  TimeBlock,
} from "@/app/types";
import { askDay } from "@/app/lib/day-core";

export type ExportContentType = "events" | "birthdays" | "blocks";

export interface SpaceEventSnapshot {
  spaceId: string;
  spaceName: string;
  postId: string;
  title: string;
  date: string;       // YYYY-MM-DD
  time: string;       // HH:mm, "00:00" für ganztägig
  location?: string;
}

export interface IcsExportInput {
  /** Eigene Termine (CalendarEvent-Storage). */
  ownEvents: CalendarEvent[];
  /** Termine aus Räumen (Posts mit badge=event), gruppiert nach spaceId. */
  spaceEvents: SpaceEventSnapshot[];
  /** Termine aus abonnierten Community-Kalendern, gruppiert nach spaceId. */
  /** Geburtstage. */
  birthdays: CalendarBirthday[];
  /** Zeitblöcke. */
  blocks: TimeBlock[];
  /** Inhaltstypen, die exportiert werden sollen. */
  contentTypes: Set<ExportContentType>;
  /** IDs der ausgewählten Layer — siehe {@link LayerId}. */
  selectedLayerIds: Set<string>;
  /** Zeitraum-Filter — YYYY-MM-DD, inklusiv. */
  rangeStart: string;
  rangeEnd: string;
}

/** Stabile Layer-IDs für die Auswahl-UI. */
export const PERSONAL_LAYER_ID = "personal";
export const spaceLayerId = (spaceId: string) => `space:${spaceId}`;

// ── Generator ────────────────────────────────────────────────────────────────

export function generateIcs(input: IcsExportInput): string {
  return askDay<string>("ics", "export", {
    ...input,
    contentTypes: [...input.contentTypes],
    selectedLayerIds: [...input.selectedLayerIds],
    now: Date.now(),
  });
}

// ── Range Presets ────────────────────────────────────────────────────────────

export type RangePreset = "thisYear" | "last12" | "next12" | "custom";

export function presetRange(preset: RangePreset, today = new Date()): { start: string; end: string } {
  return askDay<{ start: string; end: string }>("ics", "preset", {
    preset, y: today.getFullYear(), m: today.getMonth(), d: today.getDate(),
  });
}
