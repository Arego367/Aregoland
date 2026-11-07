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
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
/*
 * 4018a: the outbox's stored text — one Welcome per house, a fresher one replacing the older — is the core's
 * (`core/src/cards/house/mls_group.rs`, card 6 6.141 part 11); the store and its key stay here.
 */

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

const stored = (roomId: string) => T(localStorage.getItem(PENDING_PREFIX + roomId) ?? undefined);

export function loadWelcomePending(roomId: string): PendingWelcomeItem[] {
  return houseRoles<PendingWelcomeItem[]>('welcomePendingLoad', { text: stored(roomId) });
}

/** Ein Welcome je Raum (`welcome:<spaceId>`): ein frischeres (neue Epoch) ersetzt das ältere. */
export function addWelcomePending(roomId: string, inner: MlsWelcomeInner): void {
  writeLocal(pendingKey(roomId), houseRoles<string>('welcomePendingAdd', { text: stored(roomId), inner: T(inner) }));
}

export function removeWelcomePending(roomId: string, key: string): void {
  const remaining = houseRoles<string | null>('welcomePendingRemove', { text: stored(roomId), key: T(key) });
  if (remaining === null) localStorage.removeItem(PENDING_PREFIX + roomId);
  else writeLocal(pendingKey(roomId), remaining);
}
