/**
 * Gruppen-Einladungs-Outbox pro Peer-Room (541a).
 *
 * Pattern wie `mls/welcome-pending.ts`: Eine neu angelegte Gruppe stellt ihren
 * Mitgliedern beim Anlegen eine Einladung (`group_event` / `action: 'group_announce'`)
 * rein P2P über den DataChannel zu. Ist ein Mitglied gerade offline, landet die
 * Einladung in dieser Outbox und wird beim nächsten gemeinsamen Online-Fenster
 * nachgereicht (Flush beim `connected`-Status, siehe use-p2p-handlers.ts; ein
 * inhaltsfreier Weck-Ruf bringt den Empfänger online). Eiserne Regel: nichts
 * davon liegt je auf dem Server — die Einladung wartet lokal beim Einladenden.
 */

import type { P2PGroupEvent } from './p2p-manager';

const PENDING_PREFIX = 'aregoland_group_invite_pending_';

export interface PendingGroupInvite {
  /** Stabiler Dedupe-/Entfern-Schlüssel (eine Einladung je Gruppe und Room). */
  key: string;
  evt: P2PGroupEvent;
}

/** Eine Einladung je Gruppe: eine frischere (neueres `ts`) ersetzt die ältere. */
function inviteKey(groupId: string): string {
  return `announce:${groupId}`;
}

export function loadGroupInvitePending(roomId: string): PendingGroupInvite[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]') as PendingGroupInvite[];
  } catch {
    return [];
  }
}

export function addGroupInvitePending(roomId: string, evt: P2PGroupEvent): void {
  const key = inviteKey(evt.groupId);
  const queue = loadGroupInvitePending(roomId).filter((q) => q.key !== key);
  queue.push({ key, evt });
  try { localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue)); } catch { /* quota */ }
}

export function removeGroupInvitePending(roomId: string, key: string): void {
  const remaining = loadGroupInvitePending(roomId).filter((q) => q.key !== key);
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

/**
 * 541a: Alle noch wartenden Einladungen einer Gruppe aus sämtlichen Room-Outboxen
 * entfernen — z.B. wenn die Gruppe verlassen/aufgelöst wird, damit kein Mitglied,
 * das beim Auflösen offline war, beim nächsten Connect eine Geister-Einladung in
 * eine längst aufgelöste Gruppe bekommt.
 */
export function removeGroupInvitePendingForGroup(groupId: string): void {
  const key = inviteKey(groupId);
  for (const storageKey of Object.keys(localStorage)) {
    if (!storageKey.startsWith(PENDING_PREFIX)) continue;
    removeGroupInvitePending(storageKey.slice(PENDING_PREFIX.length), key);
  }
}
