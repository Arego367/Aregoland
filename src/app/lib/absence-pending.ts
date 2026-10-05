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
 * Der Catch-up bleibt zusätzlich über `request_sync` beim Haus-Öffnen +
 * `distributeAbsenceState` bei der nächsten Gründer-Änderung abgesichert.
 */

import type { AbsenceRelayMessage } from '@/app/types';
import { placeLocalList, readLocalList, localKeyFamily, listLocalKeys } from "@/app/lib/local-store";

const PENDING_PREFIX = 'aregoland_absence_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Abwesenheits-Nachrichten, bis die Gegenseite erreichbar ist.",
});

export interface PendingAbsenceItem {
  /** Stabiler Dedupe-/Entfern-Schlüssel, abgeleitet aus der Nachricht. */
  key: string;
  msg: AbsenceRelayMessage;
}

/**
 * Stabiler Schlüssel pro Nachricht: gleiche Aktion ersetzt die ältere im Puffer
 * (frischer Stand gewinnt), statt sich zu stapeln.
 */
export function absencePendingKey(msg: AbsenceRelayMessage): string {
  switch (msg.kind) {
    case 'sync':
      return `sync:${msg.spaceId}:${msg.senderId}`;
    case 'report':
      return `report:${msg.absence.id}`;
    case 'withdraw':
      return `withdraw:${msg.absenceId}`;
    case 'request_sync':
      return `request_sync:${msg.spaceId}`;
  }
}

/** Read through the local-store door, so a queue the storage refused (and the shelf caught) is seen (P16). */
export function loadAbsencePending(roomId: string): PendingAbsenceItem[] {
  return readLocalList<PendingAbsenceItem>(PENDING_PREFIX + roomId);
}

/**
 * Queue a message for this pair room. `false` = it lies nowhere (neither
 * stored nor on the catch-up shelf), i.e. it is NOT queued (P16).
 */
export function addAbsencePending(roomId: string, msg: AbsenceRelayMessage): boolean {
  const key = absencePendingKey(msg);
  const queue = loadAbsencePending(roomId).filter((q) => q.key !== key);
  queue.push({ key, msg });
  return placeLocalList(pendingKey(roomId), queue) !== 'nowhere';
}

/**
 * Take an item off the queue. With `msg`, only if the queued item is exactly
 * that message: a newer message with the same key, queued while the older
 * one was on its way, must stay.
 */
export function removeAbsencePending(roomId: string, key: string, msg?: AbsenceRelayMessage): void {
  const sent = msg === undefined ? null : JSON.stringify(msg);
  const remaining = loadAbsencePending(roomId)
    .filter((q) => !(q.key === key && (sent === null || JSON.stringify(q.msg) === sent)));
  // An empty list drops the key through `dropLocal`, which also clears a shelved copy.
  placeLocalList(pendingKey(roomId), remaining);
}

/** All pair rooms with queued items — including queues that only the shelf holds. */
export function listAbsencePendingRooms(): string[] {
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
}

const flushing = new Map<string, Promise<void>>();

/**
 * Re-send the queue of one pair room, in order; stop at the first failure.
 * ONE flush per room at a time: the mount drain and the 'connected' flush both
 * call this and before sent every queued item twice.
 */
export function flushAbsencePendingQueue(
  manager: { sendAbsenceRelay(roomId: string, msg: AbsenceRelayMessage): Promise<boolean> },
  roomId: string,
): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    for (const item of loadAbsencePending(roomId)) {
      const ok = await manager.sendAbsenceRelay(roomId, item.msg);
      if (!ok) break;
      removeAbsencePending(roomId, item.key, item.msg);
    }
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
}
