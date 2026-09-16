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
import type { CalendarRsvpMessage } from "@/app/lib/p2p-manager";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { FILED, notYetFiled, SENDER_UNPROVEN_WHY, type ReceiptVerdict } from "@/app/lib/receipt-verdict";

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
 * Apply a received RSVP to the local event store — bound to the line it came
 * in on, never to what the packet says about its sender (**S17**, 1740).
 *
 * WHO ANSWERED is read from the line (`transportPeerId`). The packet's
 * `responderDeviceId` is only a claim: it has to belong to the same account as
 * the line (`isSenderAccountProven`, the form the other receive handlers use,
 * **A13**), otherwise nothing is applied. Before 1740 the claim alone chose the
 * invitee entry — anyone holding an `eventId` and another invitee's id could set
 * that invitee's answer.
 *
 * WHICH ENTRY: every invitee entry that belongs to the answering PERSON, not
 * only the one with the answering device's id. The appointment means the person
 * (1645j), and the resync path already hands an invitation to a sibling device
 * (`calendar-resync.ts`, `belongsToPeer` — the same check). Device-exact, an
 * answer from that sibling matched nothing and was dropped. Only proven
 * siblings count; a claimed one does not.
 *
 * NOTHING IS DROPPED SILENTLY (**P14**, **P16**). The answer is a
 * {@link ReceiptVerdict}: only `yes` issues the receipt, and without it the
 * answer stays queued with its sender and is tried again until its deadline.
 * Every "no" here is `not-yet`, because none of them is certain to stay a no —
 * the device list of the contact can still arrive, and an event that is missing
 * cannot be told apart from one this device has not received yet.
 */
export function applyReceivedRsvp(
  rsvp: Pick<CalendarRsvpMessage, "eventId" | "responderDeviceId" | "status">,
  transportPeerId: string | null,
): ReceiptVerdict {
  if (!transportPeerId || !isSenderAccountProven(rsvp.responderDeviceId, transportPeerId)) {
    return notYetFiled(SENDER_UNPROVEN_WHY);
  }
  const events = loadCalendarEvents();
  const idx = events.findIndex((e) => e.id === rsvp.eventId);
  if (idx < 0) return notYetFiled(RSVP_NO_EVENT_WHY);
  const ev = events[idx];
  const answering = (ev.invitees ?? []).filter((i) => isSenderAccountProven(i.deviceId, transportPeerId));
  if (answering.length === 0) return notYetFiled(RSVP_NO_INVITEE_WHY);
  // A resent answer that is already recorded is filed — but not written and
  // broadcast again.
  if (answering.every((i) => i.status === rsvp.status)) return FILED;
  const hit = new Set(answering);
  ev.invitees = (ev.invitees ?? []).map((inv) => (hit.has(inv) ? { ...inv, status: rsvp.status } : inv));
  // Last-Write-Wins-Anker für Multi-Device-Sync (1079) stempeln, damit andere
  // Geräte das aktualisierte Event als „neuer" erkennen.
  ev.updatedAt = new Date().toISOString();
  events[idx] = ev;
  saveCalendarEvents(events);
  notifyChange();
  // Update an verknüpfte Geräte verteilen — RSVP-Empfang nur auf einem Gerät.
  broadcastEventUpsert(ev, 'update');
  return FILED;
}

const RSVP_NO_EVENT_WHY =
  "Zu dieser Termin-Antwort liegt hier kein Termin. Er kann gelöscht sein — oder dieses Gerät hat ihn noch nicht. Ein späterer Anlauf kann also anders ausgehen.";

const RSVP_NO_INVITEE_WHY =
  "Der Termin liegt hier, aber der Antwortende ist an dieser Leitung keinem Eingeladenen zuzuordnen: nicht (mehr) eingeladen, oder sein Gerät ist noch nicht als Gerät dieses Menschen belegt. Das Zweite kann sich ohne sein Zutun ändern.";
