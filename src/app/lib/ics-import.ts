/**
 * .ics-Datei-Import — mappt die VEVENT-Blöcke einer RFC-5545-Datei (Google,
 * Outlook, Apple) auf CalendarEvent. Bewusst kein fortlaufender Sync —
 * Aregoland wird die Quelle, nicht ein Spiegel.
 *
 * Das Zerlegen der Datei macht seit 992c unser eigener Leser `ics-parse.ts`
 * (vorher die Fremd-Bibliothek `ical.js`). Hier bleibt allein die Zuordnung auf
 * unser Termin-Modell.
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

import { parseIcsFile, type IcsEvent, type IcsTime } from "@/app/lib/ics-parse";
import { shiftDate as shiftDay, MINUTES_PER_DAY } from "@/app/lib/event-span";
import type { CalendarEvent } from "@/app/types";

const EXACT_DURATIONS: Record<number, CalendarEvent["duration"]> = {
  15: "15min",
  30: "30min",
  60: "1h",
  120: "2h",
};

const TAILWIND_COLORS = ["blue", "green", "purple", "orange", "red", "pink", "yellow", "indigo"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function timeToDateStr(t: IcsTime): string {
  return `${String(t.year).padStart(4, "0")}-${pad(t.month)}-${pad(t.day)}`;
}

function timeToTimeStr(t: IcsTime): string {
  return `${pad(t.hour)}:${pad(t.minute)}`;
}

/** Wall-clock components as a UTC timestamp — no time zone, no DST hour. */
function wallClockMs(t: IcsTime): number {
  const d = new Date(0);
  d.setUTCFullYear(t.year, t.month - 1, t.day);
  d.setUTCHours(t.hour, t.minute, t.second || 0, 0);
  return d.getTime();
}

function diffMinutes(start: IcsTime, end: IcsTime): number {
  // Wall-clock difference (explicitly ignores TZID). Through the local clock a
  // Sat 22:00 – Sun 06:00 over the October change came out as 9 hours (2944b #11).
  return Math.max(0, Math.round((wallClockMs(end) - wallClockMs(start)) / 60000));
}

function exdatesToStrings(exdates: IcsTime[]): string[] {
  const out = new Set<string>();
  for (const t of exdates) out.add(timeToDateStr(t));
  return Array.from(out).sort();
}

function pickColor(uid: string | undefined): string {
  if (!uid) return "blue";
  let hash = 0;
  for (let i = 0; i < uid.length; i++) hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
  return TAILWIND_COLORS[hash % TAILWIND_COLORS.length];
}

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
  const { events: vevents, truncated } = parseIcsFile(text);
  const untitled = opts.untitled ?? "(Ohne Titel)";

  // Pass 1: the series / single events (no RECURRENCE-ID). The same UID twice
  // without RECURRENCE-ID is one event written twice — the later one wins, so
  // the list never carries two entries with the same id.
  const masters = new Map<string, CalendarEvent>();
  const cancelledUids = new Set<string>();
  const loose: CalendarEvent[] = [];
  for (const ev of vevents) {
    if (ev.recurrenceId) continue;
    const uid = ev.uid?.trim();
    if (ev.status === "CANCELLED") {
      if (uid) cancelledUids.add(uid);
      continue;
    }
    const mapped = toCalendarEvent(ev, uid ? `ics:${uid}` : `ics:${crypto.randomUUID()}`, untitled);
    if (!mapped) continue;
    if (uid) masters.set(uid, mapped);
    else loose.push(mapped);
  }

  // Pass 2: changed / cancelled single occurrences. The original date leaves
  // the series; a changed (not cancelled) one stands next to it on its own.
  const overrides = new Map<string, CalendarEvent>();
  for (const ev of vevents) {
    if (!ev.recurrenceId) continue;
    const uid = ev.uid?.trim();
    const originalDate = timeToDateStr(ev.recurrenceId);
    if (!uid) {
      if (ev.status === "CANCELLED") continue;
      const mapped = toCalendarEvent(ev, `ics:${crypto.randomUUID()}`, untitled);
      if (mapped) loose.push(withoutRecurrence(mapped));
      continue;
    }
    if (cancelledUids.has(uid)) continue; // the whole series is cancelled
    const master = masters.get(uid);
    if (master?.rrule) {
      master.exdates = Array.from(new Set([...(master.exdates ?? []), originalDate])).sort();
    }
    if (ev.status === "CANCELLED") continue;
    const id = `ics:${uid}@${originalDate.replace(/-/g, "")}`;
    const mapped = toCalendarEvent(ev, id, untitled);
    if (mapped) overrides.set(id, withoutRecurrence(mapped));
  }

  return { events: [...masters.values(), ...overrides.values(), ...loose], truncated };
}

/** A single occurrence never carries a rule of its own. */
function withoutRecurrence(ev: CalendarEvent): CalendarEvent {
  const { rrule: _rrule, exdates: _exdates, ...rest } = ev;
  return rest;
}

function toCalendarEvent(ev: IcsEvent, id: string, untitled: string): CalendarEvent | null {
  const start = ev.start;
  if (!start) return null;

  const isAllDay = !!start.isDate;
  const date = timeToDateStr(start);
  const startTime = isAllDay ? "00:00" : timeToTimeStr(start);

  let duration: CalendarEvent["duration"] = "1h";
  let customDurationMinutes: number | undefined;
  // Mehrtägige Termine (5.4.4). Ein fremder Kalender meint mit einer Spanne
  // IMMER durchgehend — Google zeigt „Mo 9:00 bis Mi 17:00" als einen Block
  // über 56 Stunden, nicht als drei Mal 9–17. Das übernehmen wir wörtlich
  // (`spanMode: 'continuous'`), sonst behaupteten wir etwas, das im
  // Ursprungs-Kalender nicht steht.
  let endDate: string | undefined;
  let spanMode: CalendarEvent["spanMode"] | undefined;
  if (ev.end) {
    const minutes = diffMinutes(start, ev.end);
    if (isAllDay) {
      duration = "allday";
      // DTEND ist bei ganztägigen Terminen EXKLUSIV (RFC 5545): DTEND 06.08.
      // heißt, der letzte Tag ist der 05.08.
      const lastDay = shiftDay(timeToDateStr(ev.end), -1);
      if (lastDay > date) endDate = lastDay;
    } else if (minutes <= 0) {
      duration = "1h";
    } else if (minutes > MINUTES_PER_DAY || timeToDateStr(ev.end) > date) {
      // Über den Tageswechsel hinaus: Spanne bis zum End-Datum, durchgehend.
      // Die Dauer beschreibt hier — wie überall in unserem Modell — die
      // Uhrzeit am letzten Tag, nicht die Gesamtlänge.
      const endDay = timeToDateStr(ev.end);
      const windowMinutes = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY || MINUTES_PER_DAY;
      if (endDay > date) {
        endDate = endDay;
        spanMode = "continuous";
      }
      if (EXACT_DURATIONS[windowMinutes]) {
        duration = EXACT_DURATIONS[windowMinutes];
      } else {
        duration = "custom";
        customDurationMinutes = windowMinutes;
      }
    } else if (EXACT_DURATIONS[minutes]) {
      duration = EXACT_DURATIONS[minutes];
    } else {
      duration = "custom";
      customDurationMinutes = minutes;
    }
  } else if (isAllDay) {
    duration = "allday";
  }

  const uid = ev.uid?.trim();
  const title = ev.summary?.trim() || untitled;

  const description = ev.description?.trim() || undefined;
  const location = ev.location?.trim() || undefined;

  const rrule = ev.rrule;
  const exdates = exdatesToStrings(ev.exdates);

  const out: CalendarEvent = {
    id,
    title,
    date,
    startTime,
    duration,
    reminder: "none",
    reminders: [],
    color: pickColor(uid),
    address: location,
    note: description,
  };
  if (customDurationMinutes !== undefined) out.customDurationMinutes = customDurationMinutes;
  if (endDate) out.endDate = endDate;
  if (spanMode) out.spanMode = spanMode;
  if (rrule) out.rrule = rrule;
  if (exdates.length > 0) out.exdates = exdates;
  return out;
}

/** The fields an .ics file describes — what a re-import may replace. */
const IMPORTED_FIELDS = [
  "title", "date", "startTime", "duration", "customDurationMinutes",
  "endDate", "spanMode", "rrule", "exdates", "address", "note",
] as const satisfies readonly (keyof CalendarEvent)[];

/**
 * Re-import of an event that is already in the calendar (same id): the file's
 * content replaces the content fields, everything the person set here stays —
 * reminders, colour, invitees, shield, organizer. A field the file no longer
 * has is cleared.
 */
export function mergeReimportedEvent(existing: CalendarEvent, imported: CalendarEvent): CalendarEvent {
  const merged: CalendarEvent = { ...existing };
  const target = merged as unknown as Record<string, unknown>;
  const source = imported as unknown as Record<string, unknown>;
  for (const key of IMPORTED_FIELDS) {
    if (source[key] === undefined) delete target[key];
    else target[key] = source[key];
  }
  return merged;
}
