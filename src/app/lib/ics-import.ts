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
 * (Wand-Uhr-Werte aus VEVENT direkt übernommen).
 */

import { parseIcsEvents, type IcsTime } from "@/app/lib/ics-parse";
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
  return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
}

function timeToTimeStr(t: IcsTime): string {
  return `${pad(t.hour)}:${pad(t.minute)}`;
}

function diffMinutes(start: IcsTime, end: IcsTime): number {
  // Reconstruct local Dates from wall-clock components — explicitly ignores TZID.
  const s = new Date(start.year, start.month - 1, start.day, start.hour, start.minute, start.second || 0);
  const e = new Date(end.year, end.month - 1, end.day, end.hour, end.minute, end.second || 0);
  return Math.max(0, Math.round((e.getTime() - s.getTime()) / 60000));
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

/**
 * Parses an .ics-Datei (RFC 5545) and returns its VEVENTs as CalendarEvent.
 * Throws if the text isn't valid iCalendar.
 */
export function parseIcs(text: string): CalendarEvent[] {
  const vevents = parseIcsEvents(text);

  const events: CalendarEvent[] = [];
  for (const ev of vevents) {
    const start = ev.start;
    if (!start) continue;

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
    const id = uid && uid.length > 0 ? `ics:${uid}` : `ics:${crypto.randomUUID()}`;
    const title = ev.summary?.trim() || "(Ohne Titel)";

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

    events.push(out);
  }

  return events;
}
