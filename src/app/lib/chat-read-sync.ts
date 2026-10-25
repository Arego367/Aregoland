/**
 * Read on one own device — read on all of them (3495j).
 *
 * Aras: „wenn ich eine Nachricht von einem Kontakt bekomme, das geht an alle
 * meine Geräte; wenn ich sie auf einem gelesen habe, sollte sie auf allen
 * anderen verschwinden." A message reaches every own device (the sender fans
 * out), each one counts it unread and may show a notice. Until now opening the
 * chat cleared the count on that one device only.
 *
 * WHAT TRAVELS: one read mark per chat in the pot `chat_read` — the chat's id
 * and room, the ids of the newest messages the reader had, and the newest
 * message time as a fallback. Encrypted between own devices like every pot; the
 * server sees nothing of it. Last writer wins per chat.
 *
 * WHY IDS AND NOT A TIME: a received message shows the sender's time clamped to
 * each device's own clock and to the message before it (`message-time.ts`), so
 * the same message can carry a slightly different `at` on two devices. Its id
 * is the same everywhere. The time is only asked when none of the ids is known
 * here (history from before the ids lined up).
 *
 * WHAT THE OTHER DEVICE DOES: it keeps unread only the contact's messages after
 * the newest one the reader had, and its notice for that chat goes — the page
 * notice by its tag, the shell's by the chat it leads to. Nothing unread left →
 * every message notice goes.
 *
 * A SWIPED-AWAY ANDROID APP has no WebView the mark could reach. For it the
 * reader sends the silent own-device wake with kind `seen` once nothing is
 * unread on the reader any more; the shell withdraws its message notices by
 * itself (`WakeupNotifier.clearRead`), and the count follows at the next start
 * through the pot. Only then: a `seen` while the reader still has unread chats
 * would take the phone's notice for those too.
 */

import { definePot, potTravels, registerJsonArrayPot, syncUpsert } from "@/app/lib/sync-engine";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { loadPersistedChats, loadHistory, lowerChatUnread, setChatReadListener, type PersistedChat } from "@/app/lib/chats";
import { encodeNotificationTarget, targetForChat } from "@/app/lib/notification-target";
import { closeAppNotifications } from "@/app/lib/app-notification";
import { nativeClearReadWakeup } from "@/app/lib/native/bridge";
import { getDeviceSync } from "@/app/lib/device-sync";

/** Pot name at the device distributor. */
const POT_CHAT_READ = definePot<ChatReadMark>("chat_read");

const CHAT_READ_KEY = localKey("aregoland_chat_read", { travels: "pot", pot: "chat_read" });

/** How many of the newest message ids a mark carries. */
const MARK_IDS = 20;
/** Opening a chat and a live message into it come in bursts — one mark per chat and pause. */
const MARK_DEBOUNCE_MS = 1_500;
/** As push-wakeup's per-sibling throttle of the `seen` slot (SYNC_WAKEUP_THROTTLE_MS). */
const SEEN_GAP_MS = 15_000;

export interface ChatReadMark {
  /** The chat row's id (a contact's device id, a group's room id, an identity chat's id). */
  id: string;
  /** The chat's room — matches the row where the id does not. */
  roomId: string;
  /** Ids of the newest messages the reader had, oldest first. */
  ids: string[];
  /** The newest message time the reader had (ms) — fallback only. */
  upTo: number;
  updatedAt: string;
}

function readMarks(): ChatReadMark[] {
  try {
    const parsed = JSON.parse(readLocal(CHAT_READ_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function findRow(mark: Pick<ChatReadMark, "id" | "roomId">, rows = loadPersistedChats()): PersistedChat | undefined {
  return rows.find((c) => c.id === mark.id) ?? rows.find((c) => !!mark.roomId && c.roomId === mark.roomId);
}

/**
 * How many of the contact's messages in `history` came after what the mark
 * says was read. The newest of its ids known here is the line; without one, the
 * time.
 */
export function unreadAfterMark(
  history: ReadonlyArray<{ id: string; sender: string; at?: number }>,
  mark: Pick<ChatReadMark, "ids" | "upTo">,
): number {
  const ids = new Set(mark.ids);
  let line = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (ids.has(history[i].id)) { line = i; break; }
  }
  const after = line >= 0
    ? history.slice(line + 1)
    : history.filter((m) => typeof m.at === "number" && m.at > mark.upTo);
  return after.filter((m) => m.sender === "them").length;
}

function noAnyUnread(): boolean {
  return loadPersistedChats().every((c) => !c.unreadCount);
}

function withdrawNotices(row: PersistedChat): void {
  closeAppNotifications(`aregoland-msg-${row.id}`);
  if (noAnyUnread()) {
    // Nothing unread here any more: the hidden chats' shared tag and the
    // service worker's coarse ones go too, and every shell notice.
    for (const tag of ["aregoland-msg", "message", "file"]) closeAppNotifications(tag);
    nativeClearReadWakeup();
  } else {
    nativeClearReadWakeup(encodeNotificationTarget(targetForChat(row.id)));
  }
}

/** A mark from another own device — the unread here follows it. */
function applyRemoteMark(mark: ChatReadMark): void {
  const row = findRow(mark);
  if (!row) return;
  if (row.unreadCount > 0) {
    const left = unreadAfterMark(loadHistory(row.roomId), mark);
    if (left < row.unreadCount) lowerChatUnread(row.id, left);
  }
  withdrawNotices(row);
}

const pendingMarks = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * The person read `chatId` on THIS device (opened it, or a message came into
 * the open chat while the app was in front). Its mark goes to the own devices.
 */
export function noteChatRead(chatId: string): void {
  if (!chatId) return;
  const prev = pendingMarks.get(chatId);
  if (prev) clearTimeout(prev);
  pendingMarks.set(chatId, setTimeout(() => {
    pendingMarks.delete(chatId);
    writeMark(chatId);
  }, MARK_DEBOUNCE_MS));
}

function writeMark(chatId: string): void {
  const row = findRow({ id: chatId, roomId: "" });
  if (!row) return;
  const history = loadHistory(row.roomId);
  if (!history.length) return;
  const ids = history.slice(-MARK_IDS).map((m) => m.id).filter(Boolean);
  if (!ids.length) return;
  const marks = readMarks();
  const idx = marks.findIndex((m) => m.id === row.id);
  // Nothing new was read since the last mark — nothing to send.
  if (idx >= 0 && marks[idx].ids[marks[idx].ids.length - 1] === ids[ids.length - 1]) return;
  const upTo = history.reduce((max, m) => (typeof m.at === "number" && m.at > max ? m.at : max), row.sortKey || 0);
  const mark: ChatReadMark = { id: row.id, roomId: row.roomId, ids, upTo, updatedAt: new Date().toISOString() };
  if (idx >= 0) marks[idx] = mark; else marks.push(mark);
  if (!writeLocal(CHAT_READ_KEY, JSON.stringify(marks))) return;
  syncUpsert(POT_CHAT_READ, mark);
  if (noAnyUnread()) scheduleSeenWake();
}

let seenTimer: ReturnType<typeof setTimeout> | null = null;
let lastSeenAt = 0;

/** One `seen` wake per pause; one that would fall into the throttle goes when it opens. */
function scheduleSeenWake(): void {
  if (seenTimer) return;
  const wait = Math.max(0, lastSeenAt + SEEN_GAP_MS - Date.now());
  seenTimer = setTimeout(() => {
    seenTimer = null;
    // Something came in meanwhile: a `seen` now would take its notice too.
    if (!noAnyUnread()) return;
    lastSeenAt = Date.now();
    getDeviceSync().wakeSeen();
  }, wait);
}

/** The read mark this device holds for `chatId` (its own or one that came in). */
export function readMarkOf(chatId: string): ChatReadMark | null {
  return readMarks().find((m) => m.id === chatId) ?? null;
}

/** Does a read mark leave this device (pot registered, not kept here by „Nur dieses Gerät")? */
export function chatReadTravels(): boolean {
  return potTravels(POT_CHAT_READ);
}

let wired = false;

export function initChatReadSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<ChatReadMark>({
    pot: POT_CHAT_READ,
    storageKey: CHAT_READ_KEY,
    afterApply: (applied) => {
      for (const mark of applied) {
        try { applyRemoteMark(mark); } catch { /* one mark must not stop the others */ }
      }
    },
  });
  // Opening a chat (`clearChatUnread`) is reading it. After the pot stands:
  // the chats opened before this (3833) are handed over right here.
  setChatReadListener(noteChatRead);
}
