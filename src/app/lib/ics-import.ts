/**
 * .ics-Datei-Import — mappt die VEVENT-Blöcke einer RFC-5545-Datei (Google,
 * Outlook, Apple) auf CalendarEvent. Bewusst kein fortlaufender Sync —
 * Aregoland wird die Quelle, nicht ein Spiegel.
 *
 * Das Zerlegen der Datei macht seit 992c unser eigener Leser `ics-parse.ts`
 * (vorher die Fremd-Bibliothek `ical.js`). Hier bleibt allein die Zuordnung auf
 * unser Termin-Modell.
 *
 * In the core since 4022 (card 5 part 5, `core/src/cards/day/ics.rs`): the
 * mapping and the re-import merge run there; this file asks it and sets the
 * fresh random ids of events without UID (the core names their places).
 *
 * TZID-Felder werden ignoriert: alle Zeiten als lokal interpretiert
 * (Wand-Uhr-Werte aus VEVENT direkt übernommen); UTC-Zeiten (`…Z`) rechnet
 * schon der Zerleger in Ortszeit um.
 *
 * SERIEN MIT GEÄNDERTEN EINZELTERMINEN (2944b #2). Google/Outlook schreiben
 * einen verschobenen oder abgesagten Einzeltermin als eigenen VEVENT mit
 * derselben UID und `RECURRENCE-ID` (= ursprüngliches Datum). Früher bekam er
 * dieselbe ID wie die Serie und ersetzte sie — die Serie verlor ihre RRULE.
 * Jetzt: das ursprüngliche Datum wird an der Serie ausgelassen (`exdates`),
 * und der geänderte Termin steht daneben als eigener Termin mit abgeleiteter
 * ID `ics:<uid>@<YYYYMMDD>` (beim erneuten Import dieselbe). `STATUS:CANCELLED`
 * an der Serie lässt sie ganz weg, an einem Einzeltermin bleibt nur die
 * Auslassung.
 */

import { askDay } from "@/app/lib/day-core";
import { icsZone } from "@/app/lib/ics-parse";
import type { CalendarEvent } from "@/app/types";

export interface IcsParseOptions {
  /** Title for an event without SUMMARY (in the user's language). */
  untitled?: string;
}

export interface IcsImportResult {
  events: CalendarEvent[];
  /** The file had more events than the reader takes — the rest is missing. */
  truncated: boolean;
}

/**
 * Parses an .ics-Datei (RFC 5545) and returns its VEVENTs as CalendarEvent.
 * Throws if the text isn't valid iCalendar.
 */
export function parseIcs(text: string, opts: IcsParseOptions = {}): CalendarEvent[] {
  return parseIcsDetailed(text, opts).events;
}

/** {@link parseIcs} plus whether the file was cut at the event limit. */
export function parseIcsDetailed(text: string, opts: IcsParseOptions = {}): IcsImportResult {
  const out = askDay<(IcsImportResult & { fresh: number[] }) | null>("ics", "import", {
    text, zone: icsZone(text), untitled: opts.untitled,
  });
  if (!out) throw new Error("Keine iCalendar-Datei");
  for (const i of out.fresh) out.events[i].id = `ics:${crypto.randomUUID()}`;
  return { events: out.events, truncated: out.truncated };
}

/**
 * Re-import of an event that is already in the calendar (same id): the file's
 * content replaces the content fields, everything the person set here stays —
 * reminders, colour, invitees, shield, organizer. A field the file no longer
 * has is cleared.
 */
export function mergeReimportedEvent(existing: CalendarEvent, imported: CalendarEvent): CalendarEvent {
  return askDay<CalendarEvent>("ics", "merge", { existing, imported });
}
