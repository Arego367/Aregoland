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
import { writeLocal, localKeyFamily, localStorageKeys } from "@/app/lib/local-store";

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

export function loadAbsencePending(roomId: string): PendingAbsenceItem[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]') as PendingAbsenceItem[];
  } catch {
    return [];
  }
}

export function addAbsencePending(roomId: string, msg: AbsenceRelayMessage): void {
  const key = absencePendingKey(msg);
  const queue = loadAbsencePending(roomId).filter((q) => q.key !== key);
  queue.push({ key, msg });
  writeLocal(pendingKey(roomId), JSON.stringify(queue));
}

export function removeAbsencePending(roomId: string, key: string): void {
  const remaining = loadAbsencePending(roomId).filter((q) => q.key !== key);
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else writeLocal(pendingKey(roomId), JSON.stringify(remaining));
}

export function listAbsencePendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of localStorageKeys()) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
}
