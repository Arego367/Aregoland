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
    if (ev.end) {
      const minutes = diffMinutes(start, ev.end);
      if (isAllDay) {
        // All-day events span >= 24h. Multi-day all-day events collapse to a
        // single allday entry on the first day — multi-day spans aren't
        // representable in our internal model yet.
        duration = "allday";
      } else if (minutes <= 0) {
        duration = "1h";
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
    if (rrule) out.rrule = rrule;
    if (exdates.length > 0) out.exdates = exdates;

    events.push(out);
  }

  return events;
}
