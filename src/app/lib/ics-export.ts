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
 * file is written there. This file hands in the sets as lists, the stamp's
 * instant, and — part 8's rule, on the web until then — who stands in a time
 * block's window on each day of a substitute exception (`subs`).
 */

import type {
  CalendarEvent,
  CalendarBirthday,
  TimeBlock,
} from "@/app/types";
import { askDay } from "@/app/lib/day-core";
import { exceptionOn, resolveBlockOnDate } from "@/app/lib/block-substitute";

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

/** A plain YYYY-MM-DD string (the loops over exception ranges need a real bound). */
function isIsoDay(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** YYYY-MM-DD one day later (UTC fields, years 0..99 stay). */
function nextDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d + 1);
  return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/**
 * Per block, for each day of its substitute exceptions inside the window:
 * the block standing in its window that day (`stand`, only its name) and
 * which exception holds that day (`ex`) — the core writes a substitute's
 * entry from it.
 */
function substituteDays(blocks: TimeBlock[], rangeStart: string, rangeEnd: string): Array<Record<string, unknown>> {
  return blocks.map((block) => {
    const out: Record<string, unknown> = {};
    if (!Array.isArray(block.exceptions) || !isIsoDay(rangeStart) || !isIsoDay(rangeEnd)) return out;
    for (const ex of block.exceptions) {
      if (!ex?.substituteBlockId || !isIsoDay(ex.startDate) || !isIsoDay(ex.endDate)) continue;
      let cur = ex.startDate < rangeStart ? rangeStart : ex.startDate;
      const last = ex.endDate > rangeEnd ? rangeEnd : ex.endDate;
      // Past 9999 a day is no plain date and still sorts before the end.
      while (cur <= last && isIsoDay(cur)) {
        const stand = resolveBlockOnDate(block, cur, blocks);
        out[cur] = { stand: stand ? { name: stand.name } : null, ex: exceptionOn(block, cur)?.id };
        cur = nextDay(cur);
      }
    }
    return out;
  });
}

export function generateIcs(input: IcsExportInput): string {
  return askDay<string>("ics", "export", {
    ...input,
    contentTypes: [...input.contentTypes],
    selectedLayerIds: [...input.selectedLayerIds],
    now: Date.now(),
    subs: substituteDays(input.blocks, input.rangeStart, input.rangeEnd),
  });
}

// ── Range Presets ────────────────────────────────────────────────────────────

export type RangePreset = "thisYear" | "last12" | "next12" | "custom";

export function presetRange(preset: RangePreset, today = new Date()): { start: string; end: string } {
  return askDay<{ start: string; end: string }>("ics", "preset", {
    preset, y: today.getFullYear(), m: today.getMonth(), d: today.getDate(),
  });
}
