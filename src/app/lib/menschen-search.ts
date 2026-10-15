/** Suche über alle Menschen-Daten — Personen, Gruppen, Räume, Nachrichten, Anrufe (Aufgabe 1021s). */

import { formatClock, formatDate } from "@/app/lib/clock-format";
import { readLocal } from "@/app/lib/local-store";
import type { MenschenEntry } from "@/app/lib/menschen";
import { loadPersistedChats, isPersistableRoom } from "@/app/lib/chats";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { loadCallLog, type CallLogEntry } from "@/app/lib/calls";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { isBlocked } from "@/app/auth/contacts";

export interface MessageHit {
  /** ID des Eintrags zu dem die Nachricht gehört (Person/Gruppe/Raum). */
  entryId: string;
  /** Anzeigename des Chats/Raums für den Treffer. */
  chatName: string;
  /** Avatar-URL (falls vorhanden) für den Treffer. */
  chatAvatar: string;
  /** Bei Räumen: zugehörige Channel-ID (für Navigation). */
  channelId?: string;
  /** Direkt-Chat: zugehöriger roomId für deepLink. */
  roomId?: string;
  /** Gefundene Nachricht. */
  messageId: string;
  /** Voller Text der Nachricht. */
  text: string;
  /** Sender (für Direktchats: 'me' | 'them'; für Räume: Autor-Name). */
  sender: string;
  /** Zeitstempel als Date.now()-Millis. */
  timestamp: number;
  /** Nachrichtentyp. */
  kind: "direct" | "group" | "room";
}

export interface CallHit {
  call: CallLogEntry;
}

export interface SearchResults {
  people: MenschenEntry[];
  rooms: MenschenEntry[];
  messages: MessageHit[];
  calls: CallHit[];
}

const HISTORY_PREFIX = "aregoland_msg_";
const SPACE_CHATS_KEY = "aregoland_space_chats";

interface StoredMsgLite {
  id: string;
  text: string;
  sender: "me" | "them";
  timestamp: string;
  type?: "text" | "image" | "audio" | "file";
}

interface SpaceMsgLite {
  id: string;
  channelId: string;
  authorName: string;
  text: string;
  timestamp: string;
  type?: "text" | "image" | "audio" | "file";
}

interface MinimalSpace {
  id: string;
  name: string;
  channels?: { id: string }[];
  // TODO: Kompat-Pfad entfernen wenn a4 durch — alte Datensätze haben noch `subrooms`.
  rooms?: { channels?: { id: string }[] }[];
  subrooms?: { channels?: { id: string }[] }[];
}

const SPACES_KEY = "aregoland_spaces";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = readLocal(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function loadDirectHistory(roomId: string): StoredMsgLite[] {
  // Schlüssel-Konvention wie in chats.ts: 1:1-Räume ("…:…") UND Gruppen-Räume (`room-id.ts`).
  if (!roomId || !isPersistableRoom(roomId)) return [];
  try {
    const parsed: unknown = JSON.parse(readLocal(HISTORY_PREFIX + roomId) ?? "[]");
    return Array.isArray(parsed) ? (parsed as StoredMsgLite[]) : [];
  } catch {
    return [];
  }
}

function parseTs(raw: string): number {
  const n = Date.parse(raw);
  return Number.isFinite(n) ? n : 0;
}

function normalize(s: string): string {
  return s.toLocaleLowerCase("de-DE");
}

/**
 * Suche über die übergebenen Menschen-Einträge sowie alle persistierten
 * Nachrichten und Anrufe. Die Einträge werden vom Aufrufer bestimmt — so
 * respektiert die Suche automatisch jeden vorgelagerten Filter (z.B. Reiter).
 */
export function searchMenschen(query: string, visibleEntries: MenschenEntry[]): SearchResults {
  const empty: SearchResults = { people: [], rooms: [], messages: [], calls: [] };
  const q = query.trim();
  if (!q) return empty;
  const needle = normalize(q);

  // ── 1) Personen / Räume nach Name ────────────────────────────────
  const people: MenschenEntry[] = [];
  const rooms: MenschenEntry[] = [];
  const visibleIds = new Set(visibleEntries.map((e) => e.id));
  // 2943 (Tile 4 audit K7): the list folds all devices of ONE person into one
  // row (menschen.ts `collapsePersons`, same proof-mode index) — only the
  // representative id is visible. A chat or call of the person's other device
  // belongs to that row, and leads there.
  const index = buildPersonIndex({ provenOnly: true });
  const rowOfPerson = new Map<string, string>();
  for (const e of visibleEntries) if (e.kind === "person") rowOfPerson.set(index.personIdOf(e.id), e.id);
  const visibleRowOf = (id: string): string | null =>
    visibleIds.has(id) ? id : (rowOfPerson.get(index.personIdOf(id)) ?? null);
  for (const e of visibleEntries) {
    if (!normalize(e.name).includes(needle)) continue;
    if (e.kind === "person") people.push(e);
    else rooms.push(e);
  }

  // ── 2) Nachrichten in Direkt-/Gruppen-Chats ────────────────────────────────
  const messages: MessageHit[] = [];
  const persistedChats = loadPersistedChats();
  for (const chat of persistedChats) {
    // 3301 (H5b): a hidden identity's conversation is not searched either.
    if (isHiddenConversation(chat)) continue;
    const rowId = chat.isGroup ? (visibleIds.has(chat.id) ? chat.id : null) : visibleRowOf(chat.id);
    if (!rowId) continue;
    const history = loadDirectHistory(chat.roomId);
    for (const m of history) {
      if (m.type && m.type !== "text") continue;
      if (!m.text || !normalize(m.text).includes(needle)) continue;
      messages.push({
        entryId: rowId,
        chatName: chat.name,
        chatAvatar: chat.avatarUrl,
        roomId: chat.roomId,
        messageId: m.id,
        text: m.text,
        sender: m.sender,
        timestamp: parseTs(m.timestamp),
        kind: chat.isGroup ? "group" : "direct",
      });
    }
  }

  // ── 3) Nachrichten in Räumen (Spaces) ──────────────────────────────────────
  const spaceMsgs = readJson<Record<string, SpaceMsgLite[]>>(SPACE_CHATS_KEY, {});
  const spaces = readJson<MinimalSpace[]>(SPACES_KEY, []);
  // Channel → Space Lookup
  const channelToSpace = new Map<string, MinimalSpace>();
  for (const s of Array.isArray(spaces) ? spaces : []) {
    for (const ch of s.channels ?? []) channelToSpace.set(ch.id, s);
    for (const sr of s.rooms ?? s.subrooms ?? []) {
      for (const ch of sr.channels ?? []) channelToSpace.set(ch.id, s);
    }
  }
  for (const [channelId, msgs] of Object.entries(spaceMsgs && typeof spaceMsgs === "object" ? spaceMsgs : {})) {
    const space = channelToSpace.get(channelId);
    if (!space) continue;
    if (!visibleIds.has(space.id) || !Array.isArray(msgs)) continue;
    for (const m of msgs) {
      if (m.type && m.type !== "text") continue;
      if (!m.text || !normalize(m.text).includes(needle)) continue;
      messages.push({
        entryId: space.id,
        chatName: space.name,
        chatAvatar: "",
        channelId,
        messageId: m.id,
        text: m.text,
        sender: m.authorName,
        timestamp: parseTs(m.timestamp),
        kind: "room",
      });
    }
  }

  messages.sort((a, b) => b.timestamp - a.timestamp);

  // ── 4) Anruf-Verlauf ──────────────────────────────────────────────────────
  const calls: CallHit[] = [];
  for (const c of loadCallLog()) {
    // 2943 (K7): a call hit obeys the same filters as the list — tab, child
    // lock, blocked. Tapping it starts a chat; for someone the list hides
    // (blocked, filtered out) that would bring them back through the side door.
    if (isHiddenConversation({ id: c.contactId })) continue; // 3301 (H5b)
    if (!visibleRowOf(c.contactId) || isBlocked(c.contactId)) continue;
    if (callMatches(c, needle)) calls.push({ call: c });
  }

  return { people, rooms, messages, calls };
}

function callMatches(c: CallLogEntry, needle: string): boolean {
  if (normalize(c.contactName).includes(needle)) return true;
  // Datum / Uhrzeit (formatiert wie in der Liste)
  const d = new Date(c.timestamp);
  const dateStr = formatDate(d, { day: "2-digit", month: "2-digit", year: "numeric" });
  const timeStr = formatClock(d);
  if (normalize(`${dateStr} ${timeStr}`).includes(needle)) return true;
  // Typ-Schlüsselwörter
  if (needle === "audio" && c.callType === "audio") return true;
  if (needle === "video" && c.callType === "video") return true;
  if ((needle === "verpasst" || needle === "missed") && c.direction === "missed") return true;
  if ((needle === "ausgehend" || needle === "outgoing") && c.direction === "outgoing") return true;
  if ((needle === "eingehend" || needle === "incoming") && c.direction === "incoming") return true;
  // Dauer "1:23 min" oder "23s"
  if (c.durationSeconds && c.durationSeconds > 0) {
    const m = Math.floor(c.durationSeconds / 60);
    const s = c.durationSeconds % 60;
    const dur = m === 0 ? `${s}s` : `${m}:${s.toString().padStart(2, "0")} min`;
    if (normalize(dur).includes(needle)) return true;
  }
  return false;
}

export function totalHits(r: SearchResults): number {
  return r.people.length + r.rooms.length + r.messages.length + r.calls.length;
}
