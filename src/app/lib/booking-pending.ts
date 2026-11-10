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
 * 4350a: the entries lie in the travelling pot (family `house`, queue
 * `booking`, row `booking`, `house-relay-pending.ts`): any own device may
 * deliver them, they go to the recipient's Nest without a line, and towards a
 * device that acknowledges (`houseRelayAckCapable`) only its receipt clears
 * them. The old device-local key below is only read once, at start, to move
 * its entries into the pot.
 *
 * Der Catch-up bleibt zusätzlich über `request_sync` beim Haus-Öffnen +
 * `distributeBookingState` bei der nächsten Moderator-Änderung abgesichert.
 */

import type { BookingRelayMessage } from '@/app/types';
import type { AckId } from "@/app/lib/delivery-pipeline";
import { localKeyFamily } from "@/app/lib/local-store";
import { askDay } from "@/app/lib/day-core";
import {
  enrolHouseRelayQueue, houseRelayQueue, type PendingHouseRelayItem,
} from "@/app/lib/house-relay-pending";
import type { SendRoom } from "@/app/lib/send-room";
import type { WithReceipt } from "@/app/lib/circle-receipts";

const PENDING_PREFIX = 'aregoland_booking_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "4350a: alte Warteschlange je Leitung für Buchungs-Nachrichten — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});

export type PendingBookingItem = PendingHouseRelayItem<BookingRelayMessage>;

/**
 * Stabiler Schlüssel pro Nachricht: gleiche Aktion ersetzt die ältere im Puffer
 * (frischer Stand gewinnt), statt sich zu stapeln. 4025: the rule runs in the
 * core (part `bookings`); the queue itself stays here (transport).
 */
export function bookingPendingKey(msg: BookingRelayMessage): string {
  return askDay("bookings", "pendingKey", { msg });
}

export const bookingQueue = enrolHouseRelayQueue(houseRelayQueue<BookingRelayMessage>({
  kind: "booking", queue: "booking", part: "bookings", legacyPrefix: PENDING_PREFIX, legacyKey: pendingKey,
}));

/** The waiting entries of one pair room, oldest first. */
export function loadBookingPending(roomId: string): WithReceipt<PendingBookingItem>[] {
  return bookingQueue.load(roomId);
}

/**
 * Queue a message for this pair room. `ack`: the receipt id the door minted
 * for this target. `false` = it lies nowhere, i.e. it is NOT queued (P16).
 */
export function addBookingPending(roomId: string, msg: BookingRelayMessage, ack: AckId = null): boolean {
  return bookingQueue.add(roomId, msg, ack);
}

/**
 * Take an item off the queue. With `msg`, only if the queued item is exactly
 * that message: a newer message with the same key, queued while the older
 * one was on its way, must stay.
 */
export function removeBookingPending(roomId: string, key: string, msg?: BookingRelayMessage): void {
  bookingQueue.remove(roomId, key, msg);
}

/** Every pair room — of this device — with a waiting entry. */
export function listBookingPendingRooms(): string[] {
  return bookingQueue.rooms();
}

/**
 * Re-send the queue of one pair room, in order, through the common queue run
 * (`flushReceiptQueue`). ONE flush per room at a time: the mount drain and the
 * 'connected' flush both call this and before sent every queued item twice.
 */
export function flushBookingPendingQueue(
  manager: { sendBookingRelay(room: SendRoom, msg: BookingRelayMessage & { _ob?: string }): Promise<boolean>; peerSupportsHouseRelayAck(roomId: string): boolean },
  roomId: string,
): Promise<void> {
  return bookingQueue.flush({
    send: (room, msg) => manager.sendBookingRelay(room, msg),
    acknowledges: (r) => manager.peerSupportsHouseRelayAck(r),
  }, roomId);
}

/** Once, at start: the old device-local queue into the pot. Returns how many moved. */
export function migrateLegacyBookingPending(): number {
  return bookingQueue.migrate();
}
