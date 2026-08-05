/** Floating-Logik für Räume in der Menschen-Liste (siehe Aufgabe 1021h) und Pro-Raum-Anruf-Verbergen (1021i). */

import type { MenschenEntry } from "@/app/lib/menschen";
import { countUnseenChannels } from "@/app/lib/space-chat-unread";
import { loadSpaceTextColor } from "@/app/lib/spaces-domain";

const ROOM_FLOATING_KEY = "aregoland_room_floating";
const SPACES_KEY = "aregoland_spaces";
const SPACE_CHATS_KEY = "aregoland_space_chats";

/**
 * 4.6 / 873i: Pro-Haus-Benachrichtigungs-Modus.
 * "all" = alles meldet/weckt (auch normaler Chat) und zählt als ungelesen;
 * "mentions" = nur Wichtiges meldet/weckt (@Erwähnung, News/Ankündigung,
 * Moderator-Ereignisse); normaler Chat bleibt still (nur Ungelesen-Punkt);
 * "muted" = nichts meldet/weckt und keine Ungelesen-Zahl.
 * Default ist "mentions" (Aras 873o) — kein Chat-Weck-Sturm bei großen Häusern.
 */
export type RoomNotificationsMode = "all" | "mentions" | "muted";

export interface RoomFloatingSettings {
  showInMenschen: boolean;
  notifications: RoomNotificationsMode;
  /** 1021i: Anruf+Video-Knöpfe in Mitglieder-Listen verbergen (nur Detail-Bildschirm). */
  hideCallButtons: boolean;
  /**
   * 873i: Stammt `notifications` aus einer bewussten Wahl unter der HEUTIGEN
   * Bedeutung (steuert Benachrichtigungen)? Früher regelte das Feld nur die
   * Hervorhebung in der Menschen-Liste — und der alte Speicher-Pfad schrieb bei
   * JEDER Änderung (auch nur „in Hauptliste zeigen") ein `notifications: "all"`
   * mit. Ohne diesen Merker wäre ein solches Alt-„all" nicht von einer echten
   * Wahl zu unterscheiden und würde plötzlich jeden Haus-Chat melden.
   */
  modeChosen?: boolean;
}

export const DEFAULT_ROOM_FLOATING: RoomFloatingSettings = {
  showInMenschen: false,
  // 873i (Aras 873o): Standard „Nur Erwähnungen" — ein normaler Haus-Chat weckt
  // NICHT jedes Mitglied (kein Weck-Sturm bei großen Häusern), Wichtiges schon.
  notifications: "mentions",
  hideCallButtons: false,
};

/**
 * 873i: Welche Art Haus-Ereignis ist das? Entscheidet zusammen mit dem
 * pro-Haus-Modus, ob gemeldet/geweckt wird.
 *  - "chat"      = normale Chat-Nachricht im Haus (die Masse).
 *  - "important" = @Erwähnung, News/Ankündigung, Moderator-Ereignisse
 *                  (Beitritt, neues Mitglied, Meldung) — das Wichtige.
 */
export type SpaceEventClass = "chat" | "important";

/**
 * 873i: Darf dieses Haus-Ereignis melden/wecken? Reine Modus-Regel (der
 * globale `spaces`-Schalter und Ruhezeiten kommen zusätzlich über decideNotif):
 *  - "muted"    → nichts.
 *  - "mentions" → nur Wichtiges (Standard).
 *  - "all"      → auch normaler Chat.
 */
export function spaceEventAllowed(spaceId: string, cls: SpaceEventClass): boolean {
  const mode = getRoomFloatingSettings(spaceId).notifications;
  if (mode === "muted") return false;
  if (mode === "mentions") return cls === "important";
  return true;
}

interface MinimalChannel {
  id: string;
  unreadCount?: number;
  /** 873u: mit-gesyncter Kanal-Stand — Grundlage der Ungelesen-Marke. */
  lastMessageTime?: string;
}

interface MinimalMember {
  deviceId: string;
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

/**
 * 873i: Gespeicherten Modus auf die drei gültigen Werte bringen. Ein unbekannter
 * oder fehlender Wert fällt auf den Standard („mentions"), NICHT auf „all" —
 * sonst bekäme ein Bestands-Haus ohne gesetzten Wert plötzlich jeden Chat als
 * Weckruf.
 */
function normalizeMode(value: unknown): RoomNotificationsMode {
  if (value === "muted" || value === "all" || value === "mentions") return value;
  return DEFAULT_ROOM_FLOATING.notifications;
}

export function getRoomFloatingSettings(spaceId: string): RoomFloatingSettings {
  const all = loadAllFloating();
  const stored = all[spaceId];
  if (!stored) return { ...DEFAULT_ROOM_FLOATING };
  const mode = normalizeMode(stored.notifications);
  // 873i-Migration: Ein „all" OHNE Merker stammt aus der alten Bedeutung (nur
  // Listen-Hervorhebung) und wurde damals bei jeder anderen Änderung automatisch
  // mitgeschrieben — es ist also keine Wahl „melde mir jeden Chat". Vorsichtig auf
  // den heutigen Standard lesen; „muted" bleibt in beiden Bedeutungen dasselbe
  // (der Nutzer wollte Ruhe) und wird nie hochgestuft.
  const effective: RoomNotificationsMode =
    mode === "all" && !stored.modeChosen ? DEFAULT_ROOM_FLOATING.notifications : mode;
  return {
    showInMenschen: !!stored.showInMenschen,
    notifications: effective,
    hideCallButtons: !!stored.hideCallButtons,
    modeChosen: !!stored.modeChosen,
  };
}

export function setRoomFloatingSettings(
  spaceId: string,
  patch: Partial<RoomFloatingSettings>,
): RoomFloatingSettings {
  const all = loadAllFloating();
  const current = all[spaceId] ?? { ...DEFAULT_ROOM_FLOATING };
  // Der wirksame Ist-Stand (inkl. 873i-Migration), damit ein Schreiben an einem
  // ANDEREN Feld nicht versehentlich ein Alt-„all" als bewusste Wahl festschreibt.
  const effectiveCurrent = all[spaceId] ? getRoomFloatingSettings(spaceId) : current;
  const next: RoomFloatingSettings = {
    showInMenschen: patch.showInMenschen ?? effectiveCurrent.showInMenschen ?? DEFAULT_ROOM_FLOATING.showInMenschen,
    notifications: normalizeMode(patch.notifications ?? effectiveCurrent.notifications),
    hideCallButtons: patch.hideCallButtons ?? effectiveCurrent.hideCallButtons ?? DEFAULT_ROOM_FLOATING.hideCallButtons,
    // Nur ein ausdrückliches Setzen des Modus zählt als Wahl (873i).
    modeChosen: patch.notifications !== undefined ? true : !!effectiveCurrent.modeChosen,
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
  // 873u: Kein echter Zähler vorhanden (die Nachrichten liegen noch nicht auf dem
  // Gerät), aber der mit-gesyncte Kanal-Stand sagt, dass etwas kam → als 1 zählen,
  // damit das Haus in der Menschen-Liste überhaupt als „hat Neues" auftaucht.
  if (n === 0) {
    const all = [
      ...(space.channels ?? []),
      ...(space.rooms ?? space.subrooms ?? []).flatMap((sr) => sr.channels ?? []),
    ];
    if (countUnseenChannels(all) > 0) return 1;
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
      // 0.1.42: Die Fläche trägt die Haus-Farbe — die Aufschrift darauf gehört
      // mit zu dieser Wahl. Ohne Wahl bleibt der Avatar bei Weiß.
      roomTextColor: loadSpaceTextColor(space.id),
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
      if (m.deviceId) result.add(m.deviceId);
    }
  }
  return result;
}
