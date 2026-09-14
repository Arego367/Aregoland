/**
 * MLS-Welcome-Outbox pro Peer-Room (380a).
 *
 * Pattern wie `absence-pending.ts`/`booking-pending.ts`: seit dem Teardown des
 * Server-Relays `/mls/welcome-relay` läuft die Welcome-Zustellung (Modul 6.27)
 * rein P2P über den DataChannel. Ist das Ziel-Gerät offline, landet das
 * `MlsWelcomeInner` in dieser Outbox und wird beim nächsten gemeinsamen
 * Online-Fenster nachgereicht (Flush beim `connected`-Status, siehe
 * use-p2p-handlers.ts; ein inhaltsfreier Weck-Ruf bringt den Empfänger online).
 *
 * Der Catch-up bleibt zusätzlich über den periodischen Mitgliedschafts-Abgleich
 * des Gründers abgesichert (`reconcileMlsMembershipForSpace`, 340c): ein Gerät
 * ohne Group-State wird beim nächsten Tick erneut per Welcome bedacht.
 */

import type { MlsWelcomeInner } from './welcome';
import { writeLocal, localKeyFamily } from "@/app/lib/local-store";

const PENDING_PREFIX = 'aregoland_mls_welcome_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange für MLS-Willkommen an Gegenseiten, die gerade offline sind.",
});

export interface PendingWelcomeItem {
  /** Stabiler Dedupe-/Entfern-Schlüssel (ein Welcome je Raum). */
  key: string;
  inner: MlsWelcomeInner;
}

/** Ein Welcome je Raum: ein frischeres (neue Epoch) ersetzt das ältere. */
function welcomePendingKey(inner: MlsWelcomeInner): string {
  return `welcome:${inner.spaceId}`;
}

export function loadWelcomePending(roomId: string): PendingWelcomeItem[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]') as PendingWelcomeItem[];
  } catch {
    return [];
  }
}

export function addWelcomePending(roomId: string, inner: MlsWelcomeInner): void {
  const key = welcomePendingKey(inner);
  const queue = loadWelcomePending(roomId).filter((q) => q.key !== key);
  queue.push({ key, inner });
  writeLocal(pendingKey(roomId), JSON.stringify(queue));
}

export function removeWelcomePending(roomId: string, key: string): void {
  const remaining = loadWelcomePending(roomId).filter((q) => q.key !== key);
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else writeLocal(pendingKey(roomId), JSON.stringify(remaining));
}
