// ── Gossip Protocol für Space-Nachrichten und Settings-Sync ──

export const MAX_HOP_COUNT = 3;
export const BACKFILL_MAX = 50;
export const BACKFILL_DELAY_MIN = 100;
export const BACKFILL_DELAY_MAX = 500;

// ── Rollen-Hierarchie ──
// founder > admin > member/custom-roles > guest. Reguläre Mitglieder und
// Custom-Rollen (SpaceSyncPayload.customRoles) liegen über 'guest' und unter
// 'admin'. Nicht gelistete Rollen (= Custom-Rollen) erben DEFAULT_ROLE_PRIORITY,
// also denselben Rang wie 'member'.

export const ROLE_PRIORITY: Record<string, number> = {
  founder: 4,
  admin: 3,
  member: 2,
  guest: 1,
};

/** Rang für nicht gelistete Rollen (Custom-Rollen) — gleich 'member'. */
export const DEFAULT_ROLE_PRIORITY = 2;

export function rolePriority(role: string): number {
  return ROLE_PRIORITY[role] ?? DEFAULT_ROLE_PRIORITY;
}

// ── SpaceVersionMeta ──

export interface SpaceVersionMeta {
  version: number;
  lastChangedBy: string;
  lastChangedRole: string;
  lastChangedAt: string;
}

// ── Konfliktauflösung ──

export function resolveConflict(
  local: SpaceVersionMeta,
  incoming: SpaceVersionMeta,
): "accept" | "reject" {
  if (incoming.version > local.version) return "accept";
  if (incoming.version < local.version) return "reject";
  // Gleiche Version — höhere Rolle gewinnt
  const localPrio = rolePriority(local.lastChangedRole);
  const incomingPrio = rolePriority(incoming.lastChangedRole);
  if (incomingPrio > localPrio) return "accept";
  if (incomingPrio < localPrio) return "reject";
  // Gleiche Rolle — neuerer Timestamp gewinnt
  return incoming.lastChangedAt > local.lastChangedAt ? "accept" : "reject";
}

// ── SeenSet — Deduplizierung von Nachrichten ──

const SEEN_LIMIT = 500;

export class SeenSet {
  private ids: Set<string>;

  constructor() {
    this.ids = new Set();
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  add(id: string): void {
    this.ids.add(id);
    // Limit: älteste Einträge verwerfen wenn über Limit
    if (this.ids.size > SEEN_LIMIT) {
      const arr = Array.from(this.ids);
      this.ids = new Set(arr.slice(arr.length - SEEN_LIMIT));
    }
  }

  /** Hydrate aus existierenden Nachrichten (z.B. aus localStorage) */
  hydrate(messageIds: string[]): void {
    for (const id of messageIds) {
      this.ids.add(id);
    }
    if (this.ids.size > SEEN_LIMIT) {
      const arr = Array.from(this.ids);
      this.ids = new Set(arr.slice(arr.length - SEEN_LIMIT));
    }
  }
}

// ── SpaceVersionStore — Versionierung pro Space ──

const VERSION_KEY = "aregoland_space_versions";

function loadVersions(): Record<string, SpaceVersionMeta> {
  try {
    return JSON.parse(localStorage.getItem(VERSION_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function saveVersions(v: Record<string, SpaceVersionMeta>): void {
  localStorage.setItem(VERSION_KEY, JSON.stringify(v));
}

export const SpaceVersionStore = {
  get(spaceId: string): SpaceVersionMeta {
    const all = loadVersions();
    return all[spaceId] ?? { version: 0, lastChangedBy: "", lastChangedRole: "member", lastChangedAt: "" };
  },

  increment(spaceId: string, changerDeviceId: string, changerRole: string): SpaceVersionMeta {
    const all = loadVersions();
    const current = all[spaceId] ?? { version: 0, lastChangedBy: "", lastChangedRole: "member", lastChangedAt: "" };
    const updated: SpaceVersionMeta = {
      version: current.version + 1,
      lastChangedBy: changerDeviceId,
      lastChangedRole: changerRole,
      lastChangedAt: new Date().toISOString(),
    };
    all[spaceId] = updated;
    saveVersions(all);
    return updated;
  },

  set(spaceId: string, meta: SpaceVersionMeta): void {
    const all = loadVersions();
    all[spaceId] = meta;
    saveVersions(all);
  },

  shouldAccept(spaceId: string, incoming: SpaceVersionMeta): boolean {
    const local = this.get(spaceId);
    return resolveConflict(local, incoming) === "accept";
  },
};

// ── Gossip Message Types für Status & Buchung ──

export type GossipMessageType =
  | 'absence_status'
  | 'timetable_status'
  | 'chat'
  | 'settings';

export interface GossipEnvelope {
  id: string;
  type: GossipMessageType;
  spaceId: string;
  senderDeviceId: string;
  senderRole: string;
  timestamp: string;
  hop: number;
  payload: unknown;
}

/** Absence-Status Gossip — Krankmeldung an alle Space-Mitglieder verteilen */
export interface AbsenceGossipPayload {
  memberId: string;
  absenceType: 'sick' | 'vacation' | 'homeoffice' | 'other';
  label?: string;
  startDate: string;
  endDate?: string;
  visibility: 'full' | 'limited' | 'none';
}

/** Timetable-Status Gossip — Stundenplan-Änderungen (Ausfall/Vertretung) verteilen */
export interface TimetableStatusGossipPayload {
  entryId: string;
  spaceId: string;
  subject: string;
  weekday: number;
  startTime: string;
  endTime: string;
  newStatus: 'normal' | 'cancelled' | 'substitution';
  substituteTeacherName?: string;
  substituteRoom?: string;
  statusNote?: string;
  changedBy: string;
}

/** Offline-Queue für Abwesenheitsmeldungen (IndexedDB-kompatibel) */
const OFFLINE_QUEUE_KEY = 'aregoland_gossip_offline_queue';

export const OfflineGossipQueue = {
  enqueue(envelope: GossipEnvelope): void {
    const queue = this.getAll();
    queue.push(envelope);
    // Max 100 queued messages
    const trimmed = queue.slice(-100);
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(trimmed));
  },

  getAll(): GossipEnvelope[] {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) ?? '[]');
    } catch {
      return [];
    }
  },

  flush(): GossipEnvelope[] {
    const queue = this.getAll();
    localStorage.removeItem(OFFLINE_QUEUE_KEY);
    return queue;
  },

  size(): number {
    return this.getAll().length;
  },
};

// ── Digest + Backfill Helpers ──

export interface ChatDigest {
  channelId: string;
  lastMessageId: string | null;
  lastMessageTimestamp: string | null;
  messageCount: number;
  requesterId: string;
}

export function buildDigest(
  channelId: string,
  messages: { id: string; timestamp: string }[],
  requesterId: string,
): ChatDigest {
  const last = messages.length > 0 ? messages[messages.length - 1] : null;
  return {
    channelId,
    lastMessageId: last?.id ?? null,
    lastMessageTimestamp: last?.timestamp ?? null,
    messageCount: messages.length,
    requesterId,
  };
}

export function computeBackfill<T extends { id: string; timestamp: string }>(
  myMessages: T[],
  afterTimestamp: string | null,
): T[] {
  if (!afterTimestamp) {
    // Requester hat keine Nachrichten → sende die neuesten
    return myMessages.slice(-BACKFILL_MAX);
  }
  const missing = myMessages.filter(m => m.timestamp > afterTimestamp);
  return missing.slice(0, BACKFILL_MAX);
}

export function randomBackfillDelay(): number {
  return BACKFILL_DELAY_MIN + Math.random() * (BACKFILL_DELAY_MAX - BACKFILL_DELAY_MIN);
}

// ── Backfill-Bremse ──
//
// Ein `space-chat-digest` eines Peers stoesst einen vollen Backfill-Bau an: bis
// zu BACKFILL_MAX lokale Nachrichten neu versiegeln — je Medien-Nachricht ein
// IndexedDB-Lesevorgang plus AES-GCM ueber die vollen Bytes. `randomBackfillDelay`
// streut nur gegen Sync-Stuerme ueber den Server, es bremst NICHT wiederholte
// Anfragen desselben Peers. Zwei Grenzen fangen die Wiederhol-Last:
//
//  (1) Sperrzeit je Anfragendem — derselbe requesterId loest hoechstens einen
//      Bau je BACKFILL_COOLDOWN_MS aus (deckt den Burst eines einzelnen Peers).
//  (2) Globaler In-Flight-Deckel — `requesterId` ist ein reines Payload-Feld:
//      der Relay reicht Digest-Frames roh an alle Raum-Peers durch und prueft
//      den Absender nicht, ein Angreifer kann es also je Frame faelschen und (1)
//      pro-Key umgehen. Der Deckel begrenzt die Zahl gleichzeitig laufender
//      Bau-Vorgaenge hart, unabhaengig vom Key.
//
// Die Sperrzeit-Map ist auf BACKFILL_PEER_LIMIT gedeckelt (Verdraengung in
// Einfuege-Reihenfolge), damit gefaelschte IDs sie nicht unbegrenzt fuellen.
export const BACKFILL_COOLDOWN_MS = 5000;
export const BACKFILL_MAX_IN_FLIGHT = 8;
export const BACKFILL_PEER_LIMIT = 512;

export class BackfillThrottle {
  private lastServed = new Map<string, number>();
  private inFlight = 0;

  /**
   * Reserviert einen Bau-Slot fuer `requesterId`, falls die Sperrzeit abgelaufen
   * und der globale Deckel frei ist. Bei `true` ist ein In-Flight-Slot belegt und
   * die Sperrzeit gesetzt — der Aufrufer MUSS nach dem Bau (Erfolg wie Abbruch)
   * `release()` rufen. Bei `false` wird der Digest verworfen (kein Bau).
   */
  tryAcquire(requesterId: string, now: number): boolean {
    const servedAt = this.lastServed.get(requesterId);
    if (servedAt !== undefined && now - servedAt < BACKFILL_COOLDOWN_MS) return false;
    if (this.inFlight >= BACKFILL_MAX_IN_FLIGHT) return false;
    if (!this.lastServed.has(requesterId) && this.lastServed.size >= BACKFILL_PEER_LIMIT) {
      const oldest = this.lastServed.keys().next().value; // Map haelt Einfuege-Reihenfolge
      if (oldest !== undefined) this.lastServed.delete(oldest);
    }
    this.lastServed.set(requesterId, now);
    this.inFlight++;
    return true;
  }

  /** Gibt den mit `tryAcquire()` belegten Slot wieder frei. */
  release(): void {
    if (this.inFlight > 0) this.inFlight--;
  }

  /** Aktuell laufende Bau-Vorgaenge (Diagnose/Test). */
  get pending(): number {
    return this.inFlight;
  }

  /** Zahl der aktuell mit einer Sperrzeit gemerkten Peers (Diagnose/Test). */
  get trackedPeers(): number {
    return this.lastServed.size;
  }
}
