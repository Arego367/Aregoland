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
 *
 * 3882c: the marks' rules and store run in the core (card 4,
 * `core/src/cards/people/read.rs`); this file keeps the debounce, the pot, the
 * notices and the `seen` wake.
 */

import { definePot, potTravels, registerJsonArrayPot, syncUpsert } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { notifyChatsChanged, setChatReadListener } from "@/app/lib/chats";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { encodeNotificationTarget } from "@/app/lib/notification-target";
import { targetForChat } from "@/app/lib/notification-tap";
import { appIsVisible, closeAppNotifications } from "@/app/lib/app-notification";
import { nativeClearReadWakeup } from "@/app/lib/native/bridge";
import { getDeviceSync } from "@/app/lib/device-sync";

/** Pot name at the device distributor. */
const POT_CHAT_READ = definePot<ChatReadMark>("chat_read");

// The core names the key itself; the pot reads and writes it here.
const CHAT_READ_KEY = localKey("aregoland_chat_read", { travels: "pot", pot: "chat_read" });

// Opening a chat and a live message into it come in bursts — one mark per
// chat and pause (1.5 s); the `seen` wake goes as push-wakeup's per-sibling
// throttle of the `seen` slot allows (15 s). Both numbers are the core's
// (`cards/people/read.rs`, 5985j).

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

function noAnyUnread(): boolean {
  return peopleAsk<boolean>("read", { q: "noneUnread" });
}

function withdrawNotices(rowId: string, noneUnread: boolean): void {
  closeAppNotifications(`aregoland-msg-${rowId}`);
  if (noneUnread) {
    // Nothing unread here any more: the hidden chats' shared tag and the
    // service worker's coarse ones go too, and every shell notice.
    for (const tag of ["aregoland-msg", "message", "file"]) closeAppNotifications(tag);
    nativeClearReadWakeup();
  } else {
    nativeClearReadWakeup(encodeNotificationTarget(targetForChat(rowId)));
  }
}

/** A mark from another own device — the unread here follows it. */
function applyRemoteMark(mark: ChatReadMark): void {
  const { row, lowered, noneUnread } = peopleAct<{ row: string | null; lowered?: boolean; noneUnread?: boolean }>(
    "read", { op: "apply", mark: JSON.stringify(mark) });
  if (row === null || row === undefined) return;
  if (lowered) notifyChatsChanged();
  withdrawNotices(row, !!noneUnread);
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
  }, markDebounceMs()));
}

function writeMark(chatId: string): void {
  // Nothing new read since the last mark, or the write failed: no mark.
  const { mark, noneUnread } = peopleAct<{ mark: string | null; noneUnread?: boolean }>("read", { op: "mark", id: chatId, now: Date.now() });
  if (!mark) return;
  syncUpsert(POT_CHAT_READ, JSON.parse(mark) as ChatReadMark);
  if (noneUnread) scheduleSeenWake();
}

/** 7234: the chat that stands open on this screen; the receive handlers hold it and tell it here. */
let openChat: () => { id: string; roomId: string } | null = () => null;

export function setOpenChatLook(look: () => { id: string; roomId: string } | null): void {
  openChat = look;
}

/**
 * 7234: a message another own device handed on is new here. A contact hands a
 * message to ONE of the person's devices, so on the others this is where it is
 * counted unread. In the open chat it is read, as on the direct way
 * (`use-p2p-handlers.ts`). What counts says the core (`read.rs`, `Arrived`).
 */
export function noteMirroredArrival(roomId: string, messageId: string, live: boolean): void {
  const open = openChat();
  if (open?.roomId === roomId) {
    if (appIsVisible()) noteChatRead(open.id);
    return;
  }
  if (peopleAct<{ changed: boolean }>("read", { op: "arrived", room: roomId, id: messageId, live }).changed) notifyChatsChanged();
}

let markDelay: number | null = null;

/** 5985j: how long a mark waits for more reading before it is written (the core's `MARK_DEBOUNCE_MS`). */
export function markDebounceMs(): number {
  if (markDelay === null) markDelay = peopleAsk<number>("read", { q: "markDelay" });
  return markDelay;
}

/** 5985j: how long the `seen` wake waits — one per the core's `SEEN_GAP_MS` (`last` = the last one's time). */
export function seenWakeWait(last: number, now: number): number {
  return peopleAsk<number>("read", { q: "seenWait", last, now });
}

let seenTimer: ReturnType<typeof setTimeout> | null = null;
let lastSeenAt = 0;

/** One `seen` wake per pause; one that would fall into the throttle goes when it opens. */
function scheduleSeenWake(): void {
  if (seenTimer) return;
  const wait = seenWakeWait(lastSeenAt, Date.now());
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
  const mark = peopleAsk<string | null>("read", { q: "markOf", id: chatId });
  return mark ? (JSON.parse(mark) as ChatReadMark) : null;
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
