/**
 * .ics-Datei-Import — parst RFC-5545 iCalendar-Dateien (Google, Outlook, Apple)
 * und mappt VEVENT-Komponenten auf CalendarEvent. Bewusst kein fortlaufender
 * Sync — Aregoland wird die Quelle, nicht ein Spiegel.
 *
 * TZID-Felder werden in der ersten Version ignoriert: alle Zeiten als lokal
 * interpretiert (Wand-Uhr-Werte aus VEVENT direkt übernommen).
 */

import ICAL from "ical.js";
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

function timeToDateStr(t: ICAL.Time): string {
  return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
}

function timeToTimeStr(t: ICAL.Time): string {
  return `${pad(t.hour)}:${pad(t.minute)}`;
}

function diffMinutes(start: ICAL.Time, end: ICAL.Time): number {
  // Reconstruct local Dates from wall-clock components — explicitly ignores TZID.
  const s = new Date(start.year, start.month - 1, start.day, start.hour, start.minute, start.second || 0);
  const e = new Date(end.year, end.month - 1, end.day, end.hour, end.minute, end.second || 0);
  return Math.max(0, Math.round((e.getTime() - s.getTime()) / 60000));
}

function rrulePropertyToString(value: unknown): string | undefined {
  if (!value) return undefined;
  // ICAL.Recur#toString() emits a RRULE-value string like "FREQ=WEEKLY;INTERVAL=1".
  if (typeof value === "object" && value !== null && "toString" in value) {
    const s = String(value);
    return s.length > 0 ? s : undefined;
  }
  if (typeof value === "string") return value;
  return undefined;
}

function exdatesToStrings(comp: ICAL.Component): string[] {
  const out = new Set<string>();
  const props = comp.getAllProperties("exdate");
  for (const p of props) {
    const values = p.getValues() as unknown[];
    for (const v of values) {
      if (v && typeof v === "object" && "year" in v && "month" in v && "day" in v) {
        out.add(timeToDateStr(v as ICAL.Time));
      }
    }
  }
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
  const jcal = ICAL.parse(text);
  const root = new ICAL.Component(jcal);
  const vevents = root.getAllSubcomponents("vevent");

  const events: CalendarEvent[] = [];
  for (const ve of vevents) {
    const ev = new ICAL.Event(ve);
    const start = ev.startDate;
    if (!start) continue;

    const isAllDay = !!start.isDate;
    const date = timeToDateStr(start);
    const startTime = isAllDay ? "00:00" : timeToTimeStr(start);

    let duration: CalendarEvent["duration"] = "1h";
    let customDurationMinutes: number | undefined;
    if (ev.endDate) {
      const minutes = diffMinutes(start, ev.endDate);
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

    const rrule = rrulePropertyToString(ev.component.getFirstPropertyValue("rrule"));
    const exdates = exdatesToStrings(ev.component);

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
