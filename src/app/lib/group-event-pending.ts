/**
 * Gruppen-Event-Outbox pro Peer-Room.
 *
 * Verallgemeinerung der früheren Einladungs-Outbox (`group-invite-pending`):
 * ALLE Gruppen-Lifecycle-Events (`group_announce`, `member_added`,
 * `member_removed`, `meta_updated`, `left`) werden bei nicht erreichten
 * Mitgliedern (offline oder fail-closed geblockte Leitung) hier pro Ziel-Room
 * geparkt und beim nächsten gemeinsamen Online-Fenster nachgereicht (Flush
 * beim `connected`-Status, siehe use-p2p-handlers.ts; ein inhaltsfreier
 * Weck-Ruf bringt den Empfänger online). Eiserne Regel: nichts davon liegt
 * je auf dem Server — die Events warten lokal beim Sender.
 *
 * Dedupe: ein Eintrag je Event-Art (+ betroffenem Mitglied); ein frischeres
 * Event ersetzt das ältere und rückt ans Queue-Ende. So bleibt die relative
 * Reihenfolge der jeweils letzten Fassungen erhalten und der Empfänger landet
 * beim Abspielen der Queue im korrekten Endzustand (z.B. add→remove→add).
 */

import type { P2PGroupEvent } from './p2p-manager';

const PENDING_PREFIX = 'aregoland_group_event_pending_';
const LEGACY_PREFIX = 'aregoland_group_invite_pending_';

export interface PendingGroupEvent {
  /** Stabiler Dedupe-/Entfern-Schlüssel (siehe {@link groupEventKey}). */
  key: string;
  evt: P2PGroupEvent;
}

/**
 * Ein Eintrag je Event-Art und Gruppe — bei mitglieds-bezogenen Events
 * zusätzlich je betroffenem Mitglied. `left` betrifft immer den Sender selbst,
 * die Gruppe reicht als Schlüssel.
 */
function groupEventKey(evt: P2PGroupEvent): string {
  switch (evt.action) {
    case 'group_announce': return `announce:${evt.groupId}`;
    case 'meta_updated': return `meta:${evt.groupId}`;
    case 'member_added': return `member_added:${evt.groupId}:${evt.member?.deviceId ?? ''}`;
    case 'member_removed': return `member_removed:${evt.groupId}:${evt.memberDeviceId ?? ''}`;
    case 'left': return `left:${evt.groupId}`;
  }
}

/** Alte Einladungs-Outbox (Schlüssel-Format ist kompatibel) einmalig umziehen. */
let migrated = false;
function ensureMigrated(): void {
  if (migrated) return;
  migrated = true;
  try {
    for (const storageKey of Object.keys(localStorage)) {
      if (!storageKey.startsWith(LEGACY_PREFIX)) continue;
      const roomId = storageKey.slice(LEGACY_PREFIX.length);
      if (localStorage.getItem(PENDING_PREFIX + roomId) === null) {
        localStorage.setItem(PENDING_PREFIX + roomId, localStorage.getItem(storageKey) ?? '[]');
      }
      localStorage.removeItem(storageKey);
    }
  } catch { /* storage nicht verfügbar */ }
}

export function loadGroupEventPending(roomId: string): PendingGroupEvent[] {
  ensureMigrated();
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]') as PendingGroupEvent[];
  } catch {
    return [];
  }
}

/**
 * Event für einen nicht erreichten Peer parken. `peerDeviceId` ist das Gerät
 * hinter `roomId`: Wird genau dieser Peer aus der Gruppe entfernt, sind alle
 * älteren wartenden Events dieser Gruppe für ihn hinfällig und fliegen raus —
 * ein nie zugestelltes `group_announce` z.B. würde ihm sonst erst eine Gruppe
 * anlegen, aus der ihn das nachfolgende `member_removed` gleich wieder wirft.
 */
export function addGroupEventPending(roomId: string, peerDeviceId: string, evt: P2PGroupEvent): void {
  const key = groupEventKey(evt);
  const terminalForPeer = evt.action === 'member_removed' && evt.memberDeviceId === peerDeviceId;
  const queue = loadGroupEventPending(roomId).filter(
    (q) => q.key !== key && !(terminalForPeer && q.evt.groupId === evt.groupId),
  );
  queue.push({ key, evt });
  try { localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(queue)); } catch { /* quota */ }
}

/**
 * Nach ERFOLGREICHER Live-Zustellung eines frischen Events: wartende Einträge
 * dieses Rooms entfernen, die das zugestellte Event überholt hat — gleicher
 * Key sowie bei Mitglieds-Events das Gegen-Event desselben Mitglieds
 * (added↔removed). Sonst spielt der nächste Flush einen veralteten Stand nach
 * (z.B. ein gequeutes `member_added:X` NACH live zugestelltem
 * `member_removed:X` → Empfänger führt X wieder als Mitglied). Ein
 * zugestelltes `group_announce` trägt den vollen aktuellen Gruppen-Stand
 * (Meta + Mitgliederliste) und verdrängt ALLE älteren wartenden Events dieser
 * Gruppe (z.B. ein `member_removed`, das den gerade wieder Hinzugefügten beim
 * nächsten Flush erneut rauswerfen würde). Nur für frische Live-Events
 * aufrufen — beim Flush selbst wäre ein späterer Queue-Eintrag neuer als der
 * gerade zugestellte.
 */
export function clearSupersededGroupEventPending(roomId: string, evt: P2PGroupEvent): void {
  const key = groupEventKey(evt);
  const memberId = evt.action === 'member_added' ? evt.member?.deviceId
    : evt.action === 'member_removed' ? evt.memberDeviceId
    : undefined;
  const queue = loadGroupEventPending(roomId);
  const remaining = queue.filter((q) => {
    if (q.key === key) return false;
    if (evt.action === 'group_announce' && q.evt.groupId === evt.groupId) return false;
    if (memberId && q.evt.groupId === evt.groupId) {
      if (q.evt.action === 'member_added' && q.evt.member?.deviceId === memberId) return false;
      if (q.evt.action === 'member_removed' && q.evt.memberDeviceId === memberId) return false;
    }
    return true;
  });
  if (remaining.length === queue.length) return;
  try {
    if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
    else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
  } catch { /* quota */ }
}

export function removeGroupEventPending(roomId: string, key: string): void {
  ensureMigrated();
  const remaining = loadGroupEventPending(roomId).filter((q) => q.key !== key);
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

/**
 * 541a: Alle noch wartenden Events einer Gruppe aus sämtlichen Room-Outboxen
 * entfernen — beim Verlassen/Auflösen der Gruppe, damit kein Mitglied, das
 * dabei offline war, beim nächsten Connect eine Geister-Einladung oder ein
 * Geister-Update in eine längst verlassene Gruppe bekommt. Läuft VOR dem
 * Einreihen der `left`-Events (die entstehen erst nach dem Sende-Versuch),
 * der Austritt selbst wird also weiterhin nachgereicht.
 */
export function removeGroupEventPendingForGroup(groupId: string): void {
  ensureMigrated();
  for (const storageKey of Object.keys(localStorage)) {
    if (!storageKey.startsWith(PENDING_PREFIX)) continue;
    const roomId = storageKey.slice(PENDING_PREFIX.length);
    const remaining = loadGroupEventPending(roomId).filter((q) => q.evt.groupId !== groupId);
    if (remaining.length === 0) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, JSON.stringify(remaining));
  }
}
