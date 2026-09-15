/**
 * Calendar Events store — shared localStorage access used by CalendarScreen
 * and by App.tsx (to mutate when an RSVP arrives via P2P while the calendar
 * screen isn't mounted).
 */

import type { CalendarEvent, InviteStatus } from "@/app/types";
import { broadcastEventUpsert } from "@/app/lib/calendar-sync";
// Der Schlüssel kommt aus `calendar-keys.ts`, NICHT aus `calendar-sync.ts`: die
// Zeile darunter liest ihn zur Lade-Zeit, und mit `calendar-sync` liegt diese
// Datei in einem Import-Kreis (über `calendar-invitations.ts`). Der Grund steht
// im Kopf von `calendar-keys.ts` (1685q).
import { CAL_EVENTS_KEY } from "@/app/lib/calendar-keys";
import { writeLocal } from "@/app/lib/local-store";

export const CALENDAR_EVENTS_KEY = CAL_EVENTS_KEY;

export function loadCalendarEvents(): CalendarEvent[] {
  try {
    const raw = localStorage.getItem(CALENDAR_EVENTS_KEY);
    const events: CalendarEvent[] = raw ? JSON.parse(raw) : [];
    // Migrate legacy single-reminder field into the reminders array
    for (const ev of events) {
      if (!ev.reminders) {
        if (ev.reminder && ev.reminder !== "none") {
          ev.reminders = [{ preset: ev.reminder, customMinutes: ev.customReminderMinutes }];
        } else {
          ev.reminders = [];
        }
      }
    }
    return events;
  } catch {
    return [];
  }
}

export function saveCalendarEvents(events: CalendarEvent[]) {
  writeLocal(CALENDAR_EVENTS_KEY, JSON.stringify(events));
}

function notifyChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-calendar-events-changed"));
  }
}

/**
 * Apply a received RSVP to the local event store.
 * Returns true if a matching event + invitee were found and updated.
 */
export function applyReceivedRsvp(
  eventId: string,
  responderDeviceId: string,
  status: InviteStatus,
): boolean {
  const events = loadCalendarEvents();
  const idx = events.findIndex((e) => e.id === eventId);
  if (idx < 0) return false;
  const ev = events[idx];
  if (!ev.invitees) return false;
  const invIdx = ev.invitees.findIndex((i) => i.deviceId === responderDeviceId);
  if (invIdx < 0) return false;
  ev.invitees = ev.invitees.map((inv, i) => (i === invIdx ? { ...inv, status } : inv));
  // Last-Write-Wins-Anker für Multi-Device-Sync (1079) stempeln, damit andere
  // Geräte das aktualisierte Event als „neuer" erkennen.
  ev.updatedAt = new Date().toISOString();
  events[idx] = ev;
  saveCalendarEvents(events);
  notifyChange();
  // Update an verknüpfte Geräte verteilen — RSVP-Empfang nur auf einem Gerät.
  broadcastEventUpsert(ev, 'update');
  return true;
}
