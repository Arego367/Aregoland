/**
 * Buchungs-Sync — Outbox pro Peer-Room (379c).
 *
 * Pattern wie `room-task-pending.ts`: seit dem Server-Teardown läuft der
 * moderator-autoritative Buchungs-Sync (Modul 6.12) rein P2P über den
 * DataChannel statt über den entfernten Server-Relay `/booking-relay`. Ist der
 * Ziel-Peer offline, landet die `BookingRelayMessage` in dieser Outbox und wird
 * beim nächsten gemeinsamen Online-Fenster nachgereicht (flush beim
 * `connected`-Status, siehe use-p2p-handlers.ts; Mount-Drain in
 * use-calendar-sync-outbox.ts).
 *
 * Der Catch-up bleibt zusätzlich über `request_sync` beim Haus-Öffnen +
 * `distributeBookingState` bei der nächsten Moderator-Änderung abgesichert.
 */

import type { BookingRelayMessage } from '@/app/types';
import { writeLocal, localKeyFamily, localStorageKeys } from "@/app/lib/local-store";

const PENDING_PREFIX = 'aregoland_booking_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Buchungs-Nachrichten, bis die Gegenseite erreichbar ist.",
});

export interface PendingBookingItem {
  /** Stabiler Dedupe-/Entfern-Schlüssel, abgeleitet aus der Nachricht. */
  key: string;
  msg: BookingRelayMessage;
}

/**
 * Stabiler Schlüssel pro Nachricht: gleiche Aktion ersetzt die ältere im Puffer
 * (frischer Stand gewinnt), statt sich zu stapeln.
 */
export function bookingPendingKey(msg: BookingRelayMessage): string {
  switch (msg.kind) {
    case 'sync':
      return `sync:${msg.spaceId}:${msg.senderId}`;
    case 'book_slot':
      return `book_slot:${msg.templateId}:${msg.slotId}`;
    case 'cancel_slot':
      return `cancel_slot:${msg.templateId}:${msg.slotId}`;
    case 'submit_request':
      return `submit_request:${msg.request.id}`;
    case 'request_sync':
      return `request_sync:${msg.spaceId}`;
  }
}

export function loadBookingPending(roomId: string): PendingBookingItem[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]') as PendingBookingItem[];
  } catch {
    return [];
  }
}

export function addBookingPending(roomId: string, msg: BookingRelayMessage): void {
  const key = bookingPendingKey(msg);
  const queue = loadBookingPending(roomId).filter((q) => q.key !== key);
  queue.push({ key, msg });
  writeLocal(pendingKey(roomId), JSON.stringify(queue));
}

export function removeBookingPending(roomId: string, key: string): void {
  const remaining = loadBookingPending(roomId).filter((q) => q.key !== key);
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else writeLocal(pendingKey(roomId), JSON.stringify(remaining));
}

export function listBookingPendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of localStorageKeys()) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
}
