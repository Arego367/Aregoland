/** Persistente Chat-Liste + Nachrichtenverlauf — localStorage, kein Server */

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
  /** Base64-Daten für Bilder / Dateien */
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

export interface PendingMessage {
  msgId: string;
  text: string;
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
export function savePendingMessage(roomId: string, msgId: string, text: string): void {
  const all = loadPendingMessages(roomId);
  all.push({ msgId, text });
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
export function getRoomsWithPending(): string[] {
  const rooms = new Set<string>();
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PENDING_FILE_PREFIX)) {
      // 454br: auch Rooms mit wartenden Dateien anstoßen.
      const roomId = key.slice(PENDING_FILE_PREFIX.length);
      if (loadPendingFiles(roomId).length > 0) rooms.add(roomId);
    } else if (key.startsWith(PENDING_PREFIX)) {
      const roomId = key.slice(PENDING_PREFIX.length);
      if (loadPendingMessages(roomId).length > 0) rooms.add(roomId);
    }
  }
  return [...rooms];
}

// ── Pending-Datei-Queue (Sender-seitige Offline/blockiert-Warteschlange, 454br) ──
// Wie die Text-Queue, aber für Dateien/Bilder/Sprachnachrichten. Greift, wenn
// `sendFile` `false` liefert — P2P gerade nicht verbunden ODER Kind-fail-closed
// (Datei über die ungeprüfte ECDH-Leitung blockiert). Ohne diese Queue ginge eine
// vom Kind-Schutz blockierte Datei still verloren (kein Nachsenden, keine Anzeige).

const PENDING_FILE_PREFIX = 'aregoland_pendfile_';

export interface PendingFile {
  msgId: string;
  /** Base64-Daten ohne data:-Präfix — genau wie an `sendFile` übergeben. */
  fileData: string;
  fileName: string;
  fileMime: string;
}

/** Lädt die Datei-Wiederhol-Queue für einen Room */
export function loadPendingFiles(roomId: string): PendingFile[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_FILE_PREFIX + roomId) ?? '[]');
  } catch {
    return [];
  }
}

/**
 * Legt eine Datei in die Wiederhol-Queue (454br). Anders als Text kann eine Datei
 * groß sein (bis 5 MB) — übersteigt sie zusammen mit dem Verlauf das localStorage-
 * Kontingent, wird sie NICHT gequeued (kein Absturz; degradiert auf das alte
 * „einmal versucht"-Verhalten). Gibt true zurück, wenn das Vormerken geklappt hat.
 */
export function savePendingFile(roomId: string, file: PendingFile): boolean {
  try {
    const all = loadPendingFiles(roomId);
    all.push(file);
    localStorage.setItem(PENDING_FILE_PREFIX + roomId, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

/** Entfernt zugestellte Dateien aus der Wiederhol-Queue */
export function removePendingFiles(roomId: string, deliveredIds: string[]): void {
  const idSet = new Set(deliveredIds);
  const remaining = loadPendingFiles(roomId).filter((p) => !idSet.has(p.msgId));
  if (remaining.length === 0) localStorage.removeItem(PENDING_FILE_PREFIX + roomId);
  else localStorage.setItem(PENDING_FILE_PREFIX + roomId, JSON.stringify(remaining));
}

/** Löscht die gesamte Datei-Wiederhol-Queue eines Rooms */
export function clearPendingFiles(roomId: string): void {
  localStorage.removeItem(PENDING_FILE_PREFIX + roomId);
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
  clearPendingFiles(roomId);  // 454br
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
