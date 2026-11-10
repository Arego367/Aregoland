/**
 * Abwesenheits-Sync — Outbox pro Peer-Room (379d).
 *
 * Pattern wie `booking-pending.ts`: seit dem Server-Teardown läuft der
 * gründer-autoritative Abwesenheits-Sync (Modul 6.11) rein P2P über den
 * DataChannel statt über den entfernten Server-Relay `/absence-relay`. Ist der
 * Ziel-Peer offline, landet die `AbsenceRelayMessage` in dieser Outbox und wird
 * beim nächsten gemeinsamen Online-Fenster nachgereicht (flush beim
 * `connected`-Status, siehe use-p2p-handlers.ts; Mount-Drain in
 * use-calendar-sync-outbox.ts).
 *
 * 4350a: the entries lie in the travelling pot (family `house`, queue
 * `absence`, row `absence`, `house-relay-pending.ts`): any own device may
 * deliver them, they go to the recipient's Nest without a line, and towards a
 * device that acknowledges (`houseRelayAckCapable`) only its receipt clears
 * them. The old device-local key below is only read once, at start, to move
 * its entries into the pot.
 *
 * Der Catch-up bleibt zusätzlich über `request_sync` beim Haus-Öffnen +
 * `distributeAbsenceState` bei der nächsten Gründer-Änderung abgesichert.
 */

import type { AbsenceRelayMessage } from '@/app/types';
import type { AckId } from "@/app/lib/delivery-pipeline";
import { localKeyFamily } from "@/app/lib/local-store";
import { askDay } from "@/app/lib/day-core";
import {
  enrolHouseRelayQueue, houseRelayQueue, type PendingHouseRelayItem,
} from "@/app/lib/house-relay-pending";
import type { SendRoom } from "@/app/lib/send-room";
import type { WithReceipt } from "@/app/lib/circle-receipts";

const PENDING_PREFIX = 'aregoland_absence_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "4350a: alte Warteschlange je Leitung für Abwesenheits-Nachrichten — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});

export type PendingAbsenceItem = PendingHouseRelayItem<AbsenceRelayMessage>;

/**
 * Stabiler Schlüssel pro Nachricht: gleiche Aktion ersetzt die ältere im Puffer
 * (frischer Stand gewinnt), statt sich zu stapeln. 4026: answered by the
 * core's cards module (part `absence`); the queue itself is transport and
 * stays here.
 */
export function absencePendingKey(msg: AbsenceRelayMessage): string {
  return askDay("absence", "pendingKey", { msg });
}

export const absenceQueue = enrolHouseRelayQueue(houseRelayQueue<AbsenceRelayMessage>({
  kind: "absence", queue: "absence", part: "absence", legacyPrefix: PENDING_PREFIX, legacyKey: pendingKey,
}));

/** The waiting entries of one pair room, oldest first. */
export function loadAbsencePending(roomId: string): WithReceipt<PendingAbsenceItem>[] {
  return absenceQueue.load(roomId);
}

/**
 * Queue a message for this pair room. `ack`: the receipt id the door minted
 * for this target. `false` = it lies nowhere, i.e. it is NOT queued (P16).
 */
export function addAbsencePending(roomId: string, msg: AbsenceRelayMessage, ack: AckId = null): boolean {
  return absenceQueue.add(roomId, msg, ack);
}

/**
 * Take an item off the queue. With `msg`, only if the queued item is exactly
 * that message: a newer message with the same key, queued while the older
 * one was on its way, must stay.
 */
export function removeAbsencePending(roomId: string, key: string, msg?: AbsenceRelayMessage): void {
  absenceQueue.remove(roomId, key, msg);
}

/** Every pair room — of this device — with a waiting entry. */
export function listAbsencePendingRooms(): string[] {
  return absenceQueue.rooms();
}

/**
 * Re-send the queue of one pair room, in order, through the common queue run
 * (`flushReceiptQueue`). ONE flush per room at a time: the mount drain and the
 * 'connected' flush both call this and before sent every queued item twice.
 */
export function flushAbsencePendingQueue(
  manager: { sendAbsenceRelay(room: SendRoom, msg: AbsenceRelayMessage & { _ob?: string }): Promise<boolean>; peerSupportsHouseRelayAck(roomId: string): boolean },
  roomId: string,
): Promise<void> {
  return absenceQueue.flush({
    send: (room, msg) => manager.sendAbsenceRelay(room, msg),
    acknowledges: (r) => manager.peerSupportsHouseRelayAck(r),
  }, roomId);
}

/** Once, at start: the old device-local queue into the pot. Returns how many moved. */
export function migrateLegacyAbsencePending(): number {
  return absenceQueue.migrate();
}
