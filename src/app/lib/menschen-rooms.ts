/** Floating-Logik für Räume in der Menschen-Liste (siehe Aufgabe 1021h) und Pro-Raum-Anruf-Verbergen (1021i). */

import type { MenschenEntry } from "@/app/lib/menschen";

const ROOM_FLOATING_KEY = "aregoland_room_floating";
const SPACES_KEY = "aregoland_spaces";
const SPACE_CHATS_KEY = "aregoland_space_chats";

/**
 * 4.6: Steuert die Hervorhebung der Raum-Aktivität in der Menschen-Liste.
 * "all" = Aktivität zählt als ungelesen; "muted" = nur Aktivität anzeigen,
 * keine Ungelesen-Zahl. (Der früher angebotene "mentions"-Modus war nie
 * verdrahtet und wurde entfernt — alte Datensätze werden beim Lesen auf "all"
 * normalisiert.)
 */
export type RoomNotificationsMode = "all" | "muted";

export interface RoomFloatingSettings {
  showInMenschen: boolean;
  notifications: RoomNotificationsMode;
  /** 1021i: Anruf+Video-Knöpfe in Mitglieder-Listen verbergen (nur Detail-Bildschirm). */
  hideCallButtons: boolean;
  /** 1021i: Mein eigenes Kind ist Mitglied dieses Raums — aktiviert 1021l-Schutz-Logik. */
  childMode: boolean;
}

export const DEFAULT_ROOM_FLOATING: RoomFloatingSettings = {
  showInMenschen: false,
  notifications: "all",
  hideCallButtons: false,
  childMode: false,
};

interface MinimalChannel {
  id: string;
  unreadCount?: number;
}

interface MinimalMember {
  aregolandId: string;
}

interface MinimalSpace {
  id: string;
  name: string;
  color?: string;
  channels?: MinimalChannel[];
  // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze haben noch `subrooms`.
  rooms?: { channels?: MinimalChannel[] }[];
  subrooms?: { channels?: MinimalChannel[] }[];
  members?: MinimalMember[];
}

interface MinimalChatMessage {
  id: string;
  channelId: string;
  authorName: string;
  text: string;
  timestamp: string;
  type?: "text" | "image" | "audio" | "file";
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function loadAllFloating(): Record<string, RoomFloatingSettings> {
  return readJson<Record<string, RoomFloatingSettings>>(ROOM_FLOATING_KEY, {});
}

export function getRoomFloatingSettings(spaceId: string): RoomFloatingSettings {
  const all = loadAllFloating();
  const stored = all[spaceId];
  if (!stored) return { ...DEFAULT_ROOM_FLOATING };
  return {
    showInMenschen: !!stored.showInMenschen,
    // Alte "mentions"-Werte (entfernter Modus) auf "all" normalisieren.
    notifications: stored.notifications === "muted" ? "muted" : "all",
    hideCallButtons: !!stored.hideCallButtons,
    childMode: !!stored.childMode,
  };
}

export function setRoomFloatingSettings(
  spaceId: string,
  patch: Partial<RoomFloatingSettings>,
): RoomFloatingSettings {
  const all = loadAllFloating();
  const current = all[spaceId] ?? { ...DEFAULT_ROOM_FLOATING };
  const next: RoomFloatingSettings = {
    showInMenschen: patch.showInMenschen ?? current.showInMenschen ?? DEFAULT_ROOM_FLOATING.showInMenschen,
    notifications: (patch.notifications ?? current.notifications) === "muted" ? "muted" : "all",
    hideCallButtons: patch.hideCallButtons ?? current.hideCallButtons ?? DEFAULT_ROOM_FLOATING.hideCallButtons,
    childMode: patch.childMode ?? current.childMode ?? DEFAULT_ROOM_FLOATING.childMode,
  };
  all[spaceId] = next;
  writeJson(ROOM_FLOATING_KEY, all);
  return next;
}

function collectChannelIds(space: MinimalSpace): string[] {
  const ids: string[] = [];
  for (const ch of space.channels ?? []) ids.push(ch.id);
  for (const sr of space.rooms ?? space.subrooms ?? []) {
    for (const ch of sr.channels ?? []) ids.push(ch.id);
  }
  return ids;
}

function sumUnread(space: MinimalSpace): number {
  let n = 0;
  for (const ch of space.channels ?? []) n += ch.unreadCount ?? 0;
  for (const sr of space.rooms ?? space.subrooms ?? []) {
    for (const ch of sr.channels ?? []) n += ch.unreadCount ?? 0;
  }
  return n;
}

function pickLatestMessage(channelIds: string[]): MinimalChatMessage | null {
  const all = readJson<Record<string, MinimalChatMessage[]>>(SPACE_CHATS_KEY, {});
  let latest: MinimalChatMessage | null = null;
  let latestTs = -Infinity;
  for (const id of channelIds) {
    const msgs = all[id];
    if (!msgs) continue;
    for (const m of msgs) {
      const ts = Date.parse(m.timestamp);
      if (Number.isFinite(ts) && ts > latestTs) {
        latestTs = ts;
        latest = m;
      }
    }
  }
  return latest;
}

function previewFromMessage(msg: MinimalChatMessage): string {
  if (msg.type === "image") return "📷 Bild";
  if (msg.type === "audio") return "🎤 Sprachnachricht";
  if (msg.type === "file") return "📎 Datei";
  const author = msg.authorName ? `${msg.authorName}: ` : "";
  return `${author}${msg.text ?? ""}`;
}

/** Liefert MenschenEntries für alle Räume mit aktiviertem Floating. */
export function loadFloatingRoomEntries(): MenschenEntry[] {
  if (typeof window === "undefined") return [];
  const spaces = readJson<MinimalSpace[]>(SPACES_KEY, []);
  if (!spaces.length) return [];

  const result: MenschenEntry[] = [];
  for (const space of spaces) {
    const settings = getRoomFloatingSettings(space.id);
    if (!settings.showInMenschen) continue;

    const channelIds = collectChannelIds(space);
    const latest = pickLatestMessage(channelIds);
    const muted = settings.notifications === "muted";
    const unread = muted ? 0 : sumUnread(space);

    const entry: MenschenEntry = {
      id: space.id,
      kind: "room",
      avatar: "",
      name: space.name,
      unreadCount: unread,
      missedCallCount: 0,
      lastCallAt: 0,
      lastActivity: latest
        ? {
            type: "message",
            timestamp: Date.parse(latest.timestamp),
            preview: previewFromMessage(latest),
          }
        : undefined,
      roomId: space.id,
      roomChannelId: latest?.channelId,
      roomColor: space.color,
    };
    result.push(entry);
  }
  return result;
}

/**
 * 1021i: Liefert die AregolandIDs aller Personen, deren 1:1-Anruf-Knöpfe in Listen-
 * Ansichten (Menschen-Liste, Mitglieder-Anzeige) verborgen werden sollen — weil
 * sie Mitglieder eines Raums mit aktiviertem hideCallButtons-Setting sind.
 */
export function loadHiddenCallingMemberIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  const result = new Set<string>();
  const spaces = readJson<MinimalSpace[]>(SPACES_KEY, []);
  for (const space of spaces) {
    const settings = getRoomFloatingSettings(space.id);
    if (!settings.hideCallButtons) continue;
    for (const m of space.members ?? []) {
      if (m.aregolandId) result.add(m.aregolandId);
    }
  }
  return result;
}
