/** Persistente Chat-Liste + Nachrichtenverlauf — localStorage, kein Server */

import { idbGetFiles, idbPutFiles, idbAllRoomIdsWithFiles } from './pending-file-store';

// ── Chat-Liste ────────────────────────────────────────────────────────────────

const CHATS_KEY = 'aregoland_chats';

export interface PersistedChat {
  id: string;       // deviceId des Kontakts (oder Mock-ID)
  name: string;
  avatarUrl: string;
  isGroup: boolean;
  lastMessage: string;
  time: string;     // Anzeigeformat: "HH:MM"
  sortKey: number;  // Date.now() für Sortierung
  unreadCount: number;
  roomId: string;
}

export function loadPersistedChats(): PersistedChat[] {
  try {
    return JSON.parse(localStorage.getItem(CHATS_KEY) ?? '[]');
  } catch {
    return [];
  }
}

export function savePersistedChat(chat: PersistedChat): void {
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === chat.id);
  if (idx >= 0) {
    all[idx] = { ...all[idx], name: chat.name, avatarUrl: chat.avatarUrl, roomId: chat.roomId };
  } else {
    all.unshift(chat);
  }
  localStorage.setItem(CHATS_KEY, JSON.stringify(all));
}

export function updateChatLastMessage(id: string, text: string): void {
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === id);
  if (idx < 0) return;
  const now = new Date();
  const updated: PersistedChat = {
    ...all[idx],
    lastMessage: text,
    time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    sortKey: now.getTime(),
    unreadCount: 0,
  };
  all.splice(idx, 1);
  all.unshift(updated);
  localStorage.setItem(CHATS_KEY, JSON.stringify(all));
}

/**
 * Multi-Device (506, Phase 4c): aktualisiert Vorschau-Text + Sortierung eines
 * Chats aus einem GESPIEGELTEN Eintrag eines eigenen Geräts. Anders als
 * {@link updateChatLastMessage} (Sender-Sicht) wird der Ungelesen-Zähler NICHT
 * angefasst — der reguläre Empfangspfad (use-p2p-handlers) verwaltet ihn; der
 * Spiegel würde ihn sonst doppelt zählen, wenn dieselbe Nachricht auch direkt per
 * Fan-out (Phase 4b) ankam. Existiert kein Chat-Eintrag, passiert nichts (der
 * Spiegel legt keine Chats an — die Kontaktliste synct über ihren eigenen Kanal).
 */
export function applyMirroredChatPreview(roomId: string, text: string): void {
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.roomId === roomId);
  if (idx < 0) return;
  const now = new Date();
  const updated: PersistedChat = {
    ...all[idx],
    lastMessage: text,
    time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    sortKey: now.getTime(),
  };
  all.splice(idx, 1);
  all.unshift(updated);
  localStorage.setItem(CHATS_KEY, JSON.stringify(all));
}

/** Ungelesene Nachrichten um 1 erhöhen (ohne lastMessage zu ändern) */
export function incrementChatUnread(id: string): void {
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === id);
  if (idx < 0) return;
  all[idx] = { ...all[idx], unreadCount: all[idx].unreadCount + 1 };
  localStorage.setItem(CHATS_KEY, JSON.stringify(all));
}

/** Ungelesene Nachrichten auf 0 setzen (Chat wurde geöffnet) */
export function clearChatUnread(id: string): void {
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === id);
  if (idx < 0 || all[idx].unreadCount === 0) return;
  all[idx] = { ...all[idx], unreadCount: 0 };
  localStorage.setItem(CHATS_KEY, JSON.stringify(all));
}

/** Summe aller ungelesenen Nachrichten über alle Chats */
export function getTotalUnread(): number {
  return loadPersistedChats().reduce((sum, c) => sum + c.unreadCount, 0);
}

// ── Nachrichtenverlauf ────────────────────────────────────────────────────────

const HISTORY_PREFIX = 'aregoland_msg_';
const MAX_MESSAGES = 500;

/**
 * Ein speicherbarer Room ist entweder eine 1:1-Pair-Room (`id1:id2`) oder
 * eine Gruppen-Room (`group-…`). Mock-/Ein-Wort-IDs werden weiterhin nicht
 * persistiert — das hält Demo-Daten aus dem lokalen History-Topf.
 */
function isStorableRoom(roomId: string): boolean {
  return roomId.includes(':') || roomId.startsWith('group-');
}

/** Gespeicherte Nachricht — identisch mit dem Message-Interface in ChatScreen */
export interface StoredMessage {
  id: string;
  text: string;
  sender: 'me' | 'them';
  timestamp: string;
  status: 'sent' | 'delivered' | 'read' | 'pending';
  type: 'text' | 'image' | 'audio' | 'file' | 'task_discussion_marker' | 'call';
  replyTo?: { id: string; text: string; sender: string };
  isEdited?: boolean;
  /**
   * Verweis auf die Bytes im Medien-Speicher (`chat-media.ts`, IndexedDB) —
   * der Normalfall für Bilder, Videos, Sprachnachrichten und Anhänge.
   *
   * Die Bytes stecken NICHT mehr in der Nachricht: ein einziges Foto konnte den
   * ~5-MB-localStorage sonst allein füllen, und `saveHistory` scheiterte still
   * am Quota. Ausgelagert wird an der Speicher-Grenze (`externalizeMedia`),
   * nicht im Wire-Format — was über die Leitung geht, trägt weiter `fileData`.
   */
  mediaId?: string;
  /**
   * Base64-/DataURL-Daten inline. Nur noch zwei Fälle: (1) Nachrichten aus der
   * Zeit vor der Trennung, die die Migration noch nicht angefasst hat, und
   * (2) der Notfall, dass der Medien-Speicher beim Ablegen scheitert. Beim
   * Anzeigen deckt `resolveMediaUrl` beide Formen ab — direkt lesen sollte das
   * Feld niemand mehr.
   */
  fileData?: string;
  /** Original-Dateiname */
  fileName?: string;
  /** MIME-Type */
  fileMime?: string;
  /**
   * Container-Bubble-Diskussions-Marker (1155d). Wenn gesetzt, ist diese
   * Nachricht ein Kommentar zu einer Aufgabe oder Liste — wird im normalen
   * Chat-Verlauf als „📋"-Pille mit Sprung-Funktion gerendert (statt als
   * normale Text-Bubble) und parallel im Mini-Chat der Container-Bubble
   * gelistet. `relatedTaskTitle` wird beim Senden gestempelt, damit die
   * Pille auch dann eine sprechende Bezeichnung trägt, wenn der Container
   * später umbenannt oder gelöscht wird.
   */
  relatedTaskId?: string;
  relatedTaskTitle?: string;
  /**
   * Anzeige-Label des Senders (1188 — Gruppen). In 1:1-Chats redundant
   * (Name steht im Chat-Header), bei Gruppen-Nachrichten essenziell:
   * der ChatScreen zeigt es über der Bubble von `them`-Nachrichten.
   */
  senderLabel?: string;
  /** Optional: Aregoland-ID des Senders bei Gruppen-Nachrichten. */
  senderDeviceId?: string;
  /**
   * Anruf-Verlaufseintrag im Chat (440ae). Gesetzt bei `type === 'call'`.
   * Ein Anruf-Ereignis ist rein LOKAL — es wird nie über P2P verschickt,
   * jede Seite protokolliert ihren eigenen Anruf aus ihrer Sicht. Wird als
   * zentrierte Anruf-Zeile im Chat-Verlauf gerendert (wie eine normale
   * Telefon-Anrufliste), parallel zum Anruf-Log (`calls.ts`) für die
   * Menschen-Liste.
   */
  callMediaType?: 'audio' | 'video';
  callDirection?: 'incoming' | 'outgoing' | 'missed';
  /** Gesprächsdauer in Sekunden; null bei verpasst / keine Antwort. */
  callDurationSeconds?: number | null;
}

/** Lädt den Nachrichtenverlauf eines speicherbaren Rooms (1:1-Pair oder Gruppen-Room). */
export function loadHistory(roomId: string): StoredMessage[] {
  if (!isStorableRoom(roomId)) return [];
  try {
    return JSON.parse(localStorage.getItem(HISTORY_PREFIX + roomId) ?? '[]');
  } catch {
    return [];
  }
}

/** Speichert bis zu MAX_MESSAGES Nachrichten pro Room */
export function saveHistory(roomId: string, messages: StoredMessage[]): void {
  if (!isStorableRoom(roomId) || messages.length === 0) return;
  localStorage.setItem(
    HISTORY_PREFIX + roomId,
    JSON.stringify(messages.slice(-MAX_MESSAGES))
  );
}

/** Löscht den Verlauf eines Rooms (Chatverlauf löschen) */
export function clearHistory(roomId: string): void {
  localStorage.removeItem(HISTORY_PREFIX + roomId);
}

/**
 * Multi-Device (506, Phase 4c): alle Rooms, für die lokal ein Nachrichtenverlauf
 * existiert. Quelle für den Chat-Spiegel-Snapshot (chat-mirror-sync.ts), der einem
 * neu verknüpften / offline gewesenen eigenen Gerät die jüngste Historie nachreicht.
 */
export function listHistoryRoomIds(): string[] {
  const ids: string[] = [];
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(HISTORY_PREFIX)) ids.push(key.slice(HISTORY_PREFIX.length));
  }
  return ids;
}

/** Aktualisiert den Status bestimmter Nachrichten in der History */
export function updateMessagesStatus(
  roomId: string,
  msgIds: string[],
  newStatus: StoredMessage['status'],
): void {
  const history = loadHistory(roomId);
  const idSet = new Set(msgIds);
  let changed = false;
  for (const msg of history) {
    if (idSet.has(msg.id)) { msg.status = newStatus; changed = true; }
  }
  if (changed) saveHistory(roomId, history);
}

// ── Pending-Queue (Sender-seitige Offline-Warteschlange) ─────────────────────

const PENDING_PREFIX = 'aregoland_pend_';

/**
 * Alle room-gekeyten P2P-Pending-Präfixe (außer der Text-Queue oben + der IDB-
 * Datei-Queue). Quelle für den zentralen Wieder-Online-Flush, damit JEDE wartende
 * P2P-Nachricht einen Reconnect-Anstoß bekommt — nicht nur Text/Datei (757be/757bh).
 * Ein neuer Pending-Typ MUSS hier eingetragen werden, sonst hängt er auf einem noch
 * nie per Chat aktiven Room fest.
 */
const ROOM_PENDING_PREFIXES = [
  'aregoland_moments_pending_',
  'aregoland_family_group_pending_',
  'aregoland_family_round_pending_',
  'aregoland_pocket_money_pending_',
  'aregoland_group_areas_pending_',
  'aregoland_pinboard_pending_',
  'aregoland_bring_pending_',
  'aregoland_poll_pending_',
  'aregoland_cost_pending_',
  'aregoland_budget_pending_',
  'aregoland_tasks_pending_',
  'aregoland_attachment_pending_',
  'aregoland_group_event_pending_',
  'aregoland_calendar_pending_',
  'aregoland_mls_welcome_pending_',
  'aregoland_room_tasks_pending_',
  'aregoland_absence_pending_',
  'aregoland_booking_pending_',
];

export interface PendingMessage {
  msgId: string;
  text: string;
  /**
   * 664: gesetzt bei einer Gruppen-Nachricht — der Flush schickt sie dann als
   * `group_msg` (sendGroupText an genau diesen Peer) statt als 1:1-`msg`,
   * damit sie beim Empfänger im Gruppen-Verlauf landet.
   */
  groupId?: string;
}

/** Lädt die Pending-Queue für einen Room */
export function loadPendingMessages(roomId: string): PendingMessage[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]');
  } catch {
    return [];
  }
}

/** Fügt eine Nachricht zur Pending-Queue hinzu */
export function savePendingMessage(roomId: string, msgId: string, text: string, groupId?: string): void {
  const all = loadPendingMessages(roomId);
  all.push(groupId ? { msgId, text, groupId } : { msgId, text });
  localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(all));
}

/** Entfernt zugestellte Nachrichten aus der Pending-Queue */
export function removePendingMessages(roomId: string, deliveredIds: string[]): void {
  const idSet = new Set(deliveredIds);
  const remaining = loadPendingMessages(roomId).filter((p) => !idSet.has(p.msgId));
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

/** Löscht die gesamte Pending-Queue eines Rooms */
export function clearPendingMessages(roomId: string): void {
  localStorage.removeItem(PENDING_PREFIX + roomId);
}

/**
 * Alle Rooms mit wartenden (noch nicht zugestellten) Nachrichten. Quelle der
 * Wahrheit ist localStorage — überlebt App-Neustart und Frieren im Hintergrund.
 * Genutzt vom zentralen Wieder-Online-Flush (use-p2p-handlers), damit beim
 * Zurückkehren der Verbindung JEDE wartende Nachricht rausgeht, nicht nur die
 * Rooms, die zufällig gerade ein Status-Ereignis feuern.
 */
export async function getRoomsWithPending(): Promise<string[]> {
  const rooms = new Set<string>();
  // Text-Queue (localStorage)
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PENDING_PREFIX)) {
      const roomId = key.slice(PENDING_PREFIX.length);
      if (loadPendingMessages(roomId).length > 0) rooms.add(roomId);
    }
  }
  // 757bh: ALLE room-gekeyten P2P-Pending-Warteschlangen mit aufnehmen — nicht nur
  // Text + Dateien. Ein frisch verknüpfter Guardian↔Kind-Room hat keine Chat-
  // Aktivität, verbindet ohne diesen zentralen Anstoß also nie von selbst neu; ein
  // wartender Familien-Moment / eine Familien-Gruppe / Taschengeld / Gruppen-Inhalt
  // auf dieser Leitung hinge sonst fest (757be war der Familien-Gruppen-Fall, 757bh
  // der Moment-Fall — dieselbe Lücke). Die Queues entfernen ihren Key beim Leeren, ein
  // vorhandener Key mit nicht-leerem Wert = echtes Wartendes. Verbindet der Room neu,
  // reicht der 'connected'-Flush (use-p2p-handlers) ohnehin ALLE Typen nach.
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    const prefix = ROOM_PENDING_PREFIXES.find((p) => key.startsWith(p));
    if (!prefix) continue;
    const raw = localStorage.getItem(key);
    if (!raw || raw === '[]' || raw === '{}') continue;
    rooms.add(key.slice(prefix.length));
  }
  // Datei-Queue (IndexedDB, 454by) — getAllKeys liefert nur nicht-leere Rooms.
  // 454cb: Ein IndexedDB-Ausfall (Storage hart deaktiviert / bestimmte
  // Privatmodi, indexedDB.open lehnt ab) darf NICHT die bereits gesammelten
  // Text-Rooms mit verschlucken — sonst überspränge der globale Online-/
  // Sichtbar-Flush auch wartenden Text. Bei IDB-Fehler auf 'nur Text-Rooms'
  // degradieren (der per-Room 'connected'-Pfad flusht Text ohnehin direkt).
  try {
    for (const roomId of await idbAllRoomIdsWithFiles()) rooms.add(roomId);
  } catch {
    // IndexedDB nicht verfügbar — Text-Rooms bleiben erhalten.
  }
  return [...rooms];
}

// ── Pending-Datei-Queue (Sender-seitige Offline/blockiert-Warteschlange, 454br) ──
// Wie die Text-Queue, aber für Dateien/Bilder/Sprachnachrichten. Greift, wenn
// `sendFile` `false` liefert — P2P gerade nicht verbunden ODER Kind-fail-closed
// (Datei über die ungeprüfte ECDH-Leitung blockiert). Ohne diese Queue ginge eine
// vom Kind-Schutz blockierte Datei still verloren (kein Nachsenden, keine Anzeige).
//
// 454by: Speicher ist jetzt IndexedDB statt localStorage — eine Base64-Datei
// sprengt sonst das localStorage-Kontingent (~5 MB, geteilt mit dem ganzen
// Verlauf) und ging still verloren. Seit 524ci gibt es keine feste Anhang-Grenze
// mehr, IndexedDB fasst auch große Dateien. Die Funktionen sind dadurch async;
// die Queue-Semantik bleibt gleich.

export interface PendingFile {
  msgId: string;
  /** Base64-Daten ohne data:-Präfix — genau wie an `sendFile` übergeben. */
  fileData: string;
  fileName: string;
  fileMime: string;
  /** 664: gesetzt bei einer Gruppen-Datei — Flush über `sendGroupFile`. */
  groupId?: string;
}

// Per-Room-Serialisierung der Datei-Queue-Mutationen (454cb): savePendingFile und
// removePendingFiles machen read-modify-write mit einem await zwischen Lesen und
// Schreiben. Liefen zwei davon gleichzeitig auf DENSELBEN Room, läsen beide
// denselben Stand und der zweite Put überschriebe den ersten (Lost Update — genau
// die 454br/454by-Fehlerklasse). Eine kleine Promise-Kette pro Room serialisiert
// die Mutationen; Lese-Zugriffe (loadPendingFiles) bleiben ungebremst (eine
// IDB-Transaktion liefert ohnehin einen konsistenten Schnappschuss).
const fileQueueLocks = new Map<string, Promise<unknown>>();

function withFileQueueLock<T>(roomId: string, op: () => Promise<T>): Promise<T> {
  const prev = fileQueueLocks.get(roomId) ?? Promise.resolve();
  // op() läuft erst, wenn der Vorgänger fertig ist — auch nach dessen Fehler.
  const run = prev.then(op, op);
  const tail = run.catch(() => {});
  fileQueueLocks.set(roomId, tail);
  // Lock-Eintrag aufräumen, sobald niemand mehr dahinter angehängt hat.
  void tail.then(() => {
    if (fileQueueLocks.get(roomId) === tail) fileQueueLocks.delete(roomId);
  });
  return run;
}

/** Lädt die Datei-Wiederhol-Queue für einen Room */
export function loadPendingFiles(roomId: string): Promise<PendingFile[]> {
  return idbGetFiles(roomId);
}

/**
 * Legt eine Datei in die Wiederhol-Queue (454br/454by). Gibt true zurück, wenn das
 * Vormerken geklappt hat. Mit IndexedDB (454by) fasst der Speicher auch große
 * Dateien (keine feste Grenze mehr seit 524ci) — ein false tritt nur noch bei
 * echter Speicher-Erschöpfung auf; dann bleibt es beim alten Verhalten
 * (Datei-Bubble auf 'pending').
 */
export function savePendingFile(roomId: string, file: PendingFile): Promise<boolean> {
  return withFileQueueLock(roomId, async () => {
    try {
      const all = await idbGetFiles(roomId);
      all.push(file);
      await idbPutFiles(roomId, all);
      return true;
    } catch {
      return false;
    }
  });
}

/** Entfernt zugestellte Dateien aus der Wiederhol-Queue */
export function removePendingFiles(roomId: string, deliveredIds: string[]): Promise<void> {
  return withFileQueueLock(roomId, async () => {
    const idSet = new Set(deliveredIds);
    const remaining = (await idbGetFiles(roomId)).filter((p) => !idSet.has(p.msgId));
    await idbPutFiles(roomId, remaining);
  });
}

/** Löscht die gesamte Datei-Wiederhol-Queue eines Rooms */
export function clearPendingFiles(roomId: string): Promise<void> {
  return withFileQueueLock(roomId, () => idbPutFiles(roomId, []));
}

// ── Pending-Chat-Clear (Outbox für 'Für beide löschen' wenn Peer offline) ────

const PENDING_CLEAR_PREFIX = 'aregoland_pend_clear_';

/** Markiert dass für diesen Room ein „Für beide löschen"-Befehl ans Peer aussteht */
export function savePendingChatClear(roomId: string): void {
  if (!roomId.includes(':')) return;  // nur 1:1; Gruppen-Clear läuft anders
  localStorage.setItem(PENDING_CLEAR_PREFIX + roomId, '1');
}

export function hasPendingChatClear(roomId: string): boolean {
  return localStorage.getItem(PENDING_CLEAR_PREFIX + roomId) === '1';
}

export function clearPendingChatClear(roomId: string): void {
  localStorage.removeItem(PENDING_CLEAR_PREFIX + roomId);
}

/**
 * Lokales Aufräumen beim Chatverlauf-Löschen.
 * Entfernt History und alle ausstehenden Nachrichten für diesen Room.
 * Wird sowohl beim eigenen „Nur lokal/Für beide löschen" als auch beim
 * Empfang eines `chat_clear`-Signals vom Peer aufgerufen.
 */
export function clearChatLocal(roomId: string): void {
  clearHistory(roomId);
  clearPendingMessages(roomId);
  void clearPendingFiles(roomId);  // 454br/454by — async (IndexedDB), Cleanup
}

/** Prüft, ob ein Room speicherbar ist (1:1 oder Gruppe). */
export function isPersistableRoom(roomId: string): boolean {
  return isStorableRoom(roomId);
}

// ── Contact-Status (Berechtigungssystem) ─────────────────────────────────────
//
//  'mutual'  — beide haben sich gegenseitig hinzugefügt → voller Chat
//  'pending' — nur der andere hat mich hinzugefügt, ich muss zurück hinzufügen → lesen, nicht schreiben
//  'removed' — der andere hat mich entfernt → Chat sichtbar aber gesperrt
//

const STATUS_KEY = 'aregoland_contact_status';

export type ContactStatus = 'mutual' | 'pending' | 'removed';

export function loadContactStatuses(): Record<string, ContactStatus> {
  try {
    return JSON.parse(localStorage.getItem(STATUS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function getContactStatus(deviceId: string): ContactStatus | null {
  return loadContactStatuses()[deviceId] ?? null;
}

export function setContactStatus(deviceId: string, status: ContactStatus): void {
  const all = loadContactStatuses();
  all[deviceId] = status;
  localStorage.setItem(STATUS_KEY, JSON.stringify(all));
}

export function deleteContactStatus(deviceId: string): void {
  const all = loadContactStatuses();
  delete all[deviceId];
  localStorage.setItem(STATUS_KEY, JSON.stringify(all));
}

/** Entfernt einen einzelnen Chat aus der persistierten Chat-Liste */
export function removePersistedChat(chatId: string): void {
  const all = loadPersistedChats();
  const filtered = all.filter((c) => c.id !== chatId);
  localStorage.setItem(CHATS_KEY, JSON.stringify(filtered));
}
