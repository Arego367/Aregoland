/**
 * 4349: the three chat signals in the travelling pot — the corrected text of a
 * 1:1 message (`msg_edit`, row `message-edit`), „delete" of one message for
 * both (`msg_delete`, row `message-delete`) and „delete for both" of a whole
 * 1:1 chat (`chat_clear`, row `chat-clear`). Aras 4220cr: the send box holds
 * for every content kind but calls.
 *
 * BEFORE. A correction waited on the device that wrote it, in a queue of its
 * own without a receipt (`aregoland_edit_pending_<room>`), and went to the one
 * device the chat was open with; a deletion had no queue at all — sent while
 * the other side was off, it was gone and the other side kept the message
 * (2150 item 2); a deleted chat was a mark in the core's chat list
 * (`aregoland_pend_clear_<room>`), sent once on the next connect. None of them
 * reached the recipient's Nest.
 *
 * NOW each is an order of the pot (family `chat`, `circle-pot.ts`): it goes
 * to every device the message went to (`anchor-fanout`), every own device may
 * deliver it (the three rules of the pot — the receipt id travels, the brake,
 * recognition before delivery), and without a line it goes to the
 * recipient's Nest. Towards a device that acknowledges chat signals
 * (`chatSignalAckCapable`) only its receipt (`_ob` → `pkt_ack`) clears the
 * entry; towards an older one the send success clears it, as before.
 *
 * 7140: the correction and the deletion of a message in a GROUP lie in the same
 * two queues, one entry per member, with the group's id. They go out under tags of
 * their own (`group_msg_edit`, `group_msg_delete`): an app from before 7140 knows
 * them not and so gives no receipt — the entry waits until that app is updated,
 * instead of being called filed by one that looked for it in the 1:1 chat.
 *
 * The marks (`_receipt`: receipt id, counter, deadline) and their rules are
 * the circle queues' (`circle-receipts.ts`, card 11 in the core) — the same
 * queue, a different family.
 */
import type { AckId } from "@/app/lib/delivery-pipeline";
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, receiptQueue, stampReceipt, type CircleReceiptKind, type ReceiptQueueOps, type ReceiptQueueStore,
  type WithReceipt,
} from "@/app/lib/circle-receipts";
import {
  circleQueueRooms, loadCircleQueue, mayDeliverCircleItem, moveLegacyCircleQueue, writeCircleQueue, type ChatPotQueue,
} from "@/app/lib/circle-pot";
import { listLocalKeys, localKeyFamily } from "@/app/lib/local-store";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/** A correction waiting for its devices: the newest text of one message. */
export interface PendingEditItem {
  /** The message whose text changes — also the key of the entry. */
  msgId: string;
  /** The last corrected text (never an intermediate one). */
  text: string;
  /** 7140: the group the message stands in; missing for a 1:1 chat. */
  groupId?: string;
}

/** A deletion of one message waiting for its devices. */
export interface PendingDeleteItem {
  msgId: string;
  /** 7140: as in {@link PendingEditItem}. */
  groupId?: string;
}

/** „Delete for both" of a whole chat, waiting — one per line. */
export interface PendingClearItem {
  /** When it was asked for (ms): tells two asks apart, and goes along (`ChatClearReach.at`). */
  at: number;
  /** 7137: how far it reaches (`ChatClearReach`); missing on one laid before 7137. */
  upTo?: number;
  last?: string;
}

// ── 5984j: the queues' own rules ─────────────────────────────────────────────

/** The six chat-signal queues of the pot, in the order they are swept. */
export type ChatSignalQueue = "edit" | "delete" | "clear" | "restore-ask" | "restore-grant" | "resync";

/** A question of card 0's part `sendtable` (5984j: the queues' rules are the core's). */
const sig = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.App, { sendtable: q });
let signalQueues: ChatSignalQueue[] | null = null;

/** The six queues in their order (`listChatSignalRooms`, the receipt sweep). */
export function chatSignalQueues(): ChatSignalQueue[] {
  return [...(signalQueues ??= sig<ChatSignalQueue[]>({ q: "sigQueues" }))];
}

/**
 * How a queue takes a new entry: a correction and a deletion replace the
 * older entry of the same message (`message`); the others hold one per line —
 * the newest replaces it (`line`).
 */
export function chatSignalKeep(queue: ChatSignalQueue): "message" | "line" {
  return sig({ q: "sigKeep", queue });
}

/** „Delete for both" of a whole chat goes only on a pair room (1:1). */
export function chatSignalClearMay(roomId: string): boolean {
  return sig({ q: "sigClearMay", room: roomId });
}

/** A removal writes only when it took something away. */
export function chatSignalWrite(before: number, after: number): boolean {
  return sig({ q: "sigWrite", before, after });
}

/** Receipts clear (and entries are asked for) only on a line with a target; a removal needs ids. */
export function chatSignalAckGate(s: { ids: number; target: boolean }): boolean {
  return sig({ q: "sigAckGate", ids: s.ids, target: s.target });
}

/**
 * The old „delete for both" mark of one room at start: a room this account
 * cannot name stays lying (`skip`); a mark the pot does not hold yet is laid
 * there first (`lay`, the mark goes only once it is stored); else the mark
 * goes (`unmark`).
 */
export function chatSignalMove(s: { target: boolean; marked: boolean; pending: boolean }): "skip" | "lay" | "unmark" {
  return sig({ q: "sigMove", target: s.target, marked: s.marked, pending: s.pending });
}

/** What stays of a queue when a new entry comes (read only for a per-message queue). */
function kept<T>(queue: ChatSignalQueue, items: () => WithReceipt<T>[], msgId?: string): WithReceipt<T>[] {
  return chatSignalKeep(queue) === "message" ? items().filter((q) => (q as { msgId?: string }).msgId !== msgId) : [];
}

/** Write what is kept — only when something was taken away. */
function cleared<T>(items: WithReceipt<T>[], keep: WithReceipt<T>[], write: (k: WithReceipt<T>[]) => unknown): void {
  if (chatSignalWrite(items.length, keep.length)) write(keep);
}

// ── The old device-local keys (moved into the pot once, at start) ───────────

const EDIT_PREFIX = "aregoland_edit_pending_";
const editPendingKey = localKeyFamily(EDIT_PREFIX, {
  stays: "transport",
  why: "4349: alte Warteschlange je Leitung für Bearbeitungen — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});
const CLEAR_PREFIX = "aregoland_pend_clear_";

// ── The three queues ─────────────────────────────────────────────────────────

function load<T>(roomId: string, queue: ChatPotQueue): WithReceipt<T>[] {
  return loadCircleQueue<WithReceipt<T>>(roomId, queue);
}

function writer<T>(queue: ChatPotQueue, kind: CircleReceiptKind) {
  return (roomId: string, items: WithReceipt<T>[]): boolean => {
    const stored = writeCircleQueue(roomId, queue, kind, items);
    announceCirclePending();
    return stored;
  };
}

export const writeEditPending = writer<PendingEditItem>("edit", "message-edit");
export const writeDeletePending = writer<PendingDeleteItem>("delete", "message-delete");
export const writeChatClearPending = writer<PendingClearItem>("clear", "chat-clear");

export function loadEditPending(roomId: string): WithReceipt<PendingEditItem>[] {
  return load<PendingEditItem>(roomId, "edit");
}

/**
 * Queue the newest text of a message. An older text of the same message goes
 * (its order clears on every device). `ack`: the receipt id the door minted
 * for this target. `false`: nothing stored (1409f).
 */
export function addEditPending(roomId: string, msgId: string, text: string, ack: AckId = null, groupId?: string): boolean {
  const rest = kept("edit", () => loadEditPending(roomId), msgId);
  return writeEditPending(roomId, [...rest, stampReceipt({ msgId, text, ...(groupId ? { groupId } : {}) }, "message-edit", ack)]);
}

export function removeEditPending(roomId: string, msgId: string): void {
  const items = loadEditPending(roomId);
  cleared(items, kept("edit", () => items, msgId), (k) => writeEditPending(roomId, k));
}

/** Every waiting correction of one line goes (the chat's history was deleted). */
export function clearEditPending(roomId: string): void {
  cleared(loadEditPending(roomId), [], (k) => writeEditPending(roomId, k));
}

export function loadDeletePending(roomId: string): WithReceipt<PendingDeleteItem>[] {
  return load<PendingDeleteItem>(roomId, "delete");
}

/** Queue „delete for both" of one message. `false`: nothing stored. */
export function addDeletePending(roomId: string, msgId: string, ack: AckId = null, groupId?: string): boolean {
  const rest = kept("delete", () => loadDeletePending(roomId), msgId);
  return writeDeletePending(roomId, [...rest, stampReceipt({ msgId, ...(groupId ? { groupId } : {}) }, "message-delete", ack)]);
}

export function removeDeletePending(roomId: string, msgId: string): void {
  const items = loadDeletePending(roomId);
  cleared(items, kept("delete", () => items, msgId), (k) => writeDeletePending(roomId, k));
}

export function clearDeletePending(roomId: string): void {
  cleared(loadDeletePending(roomId), [], (k) => writeDeletePending(roomId, k));
}

export function loadChatClearPending(roomId: string): WithReceipt<PendingClearItem>[] {
  return load<PendingClearItem>(roomId, "clear");
}

/**
 * Queue „delete for both" of the whole chat on this pair room — only 1:1 (a
 * group's clear runs another way). One per line: a second ask replaces the
 * first. `false`: nothing stored (2912w — the caller says so).
 */
export function savePendingChatClear(roomId: string, ack: AckId = null, reach: { upTo?: number; last?: string; at?: number } = {}): boolean {
  if (!chatSignalClearMay(roomId)) return false;
  return writeChatClearPending(roomId, [...kept("clear", () => loadChatClearPending(roomId)), stampReceipt({ at: Date.now(), ...reach }, "chat-clear", ack)]);
}

export function hasPendingChatClear(roomId: string): boolean {
  return loadChatClearPending(roomId).length > 0;
}

export function clearPendingChatClear(roomId: string): void {
  cleared(loadChatClearPending(roomId), [], (k) => writeChatClearPending(roomId, k));
}

// ── 4349b: the history restore — the ask and the yes ─────────────────────────

/**
 * My ask for the shared history of a 1:1 chat, waiting to reach the contact.
 * `askedBy` is the device that asked and will be filled — a sister device that
 * delivers the ask names it, and the contact answers THAT device. The proof
 * that this device asked stays on it (`history-restore.ts`, its own key).
 */
export interface PendingRestoreAsk {
  requestId: string;
  askedBy: string;
}

/**
 * My „Ja" to a contact's ask, waiting to reach the device that asked (the
 * order's target). No messages: whoever delivers builds the packets from its
 * own copy of the chat (row `history-restore-grant`).
 */
export interface PendingRestoreGrant {
  requestId: string;
  grantedAt: number;
}

export const writeRestoreAskPending = writer<PendingRestoreAsk>("restore-ask", "history-restore-ask");
export const writeRestoreGrantPending = writer<PendingRestoreGrant>("restore-grant", "history-restore-grant");

export function loadRestoreAskPending(roomId: string): WithReceipt<PendingRestoreAsk>[] {
  return load<PendingRestoreAsk>(roomId, "restore-ask");
}

/** One ask per line: a newer one replaces the older. `false`: nothing stored. */
export function addRestoreAskPending(roomId: string, item: PendingRestoreAsk, ack: AckId = null): boolean {
  return writeRestoreAskPending(roomId, [...kept("restore-ask", () => loadRestoreAskPending(roomId)), stampReceipt(item, "history-restore-ask", ack)]);
}

export function clearRestoreAskPending(roomId: string): void {
  cleared(loadRestoreAskPending(roomId), [], (k) => writeRestoreAskPending(roomId, k));
}

export function loadRestoreGrantPending(roomId: string): WithReceipt<PendingRestoreGrant>[] {
  return load<PendingRestoreGrant>(roomId, "restore-grant");
}

/** One yes per line (towards the asking device): a newer one replaces the older. */
export function addRestoreGrantPending(roomId: string, item: PendingRestoreGrant, ack: AckId = null): boolean {
  return writeRestoreGrantPending(roomId, [...kept("restore-grant", () => loadRestoreGrantPending(roomId)), stampReceipt(item, "history-restore-grant", ack)]);
}

export function clearRestoreGrantPending(roomId: string): void {
  cleared(loadRestoreGrantPending(roomId), [], (k) => writeRestoreGrantPending(roomId, k));
}

/**
 * 4349c: the shared appointments owed to a device that asked for its history
 * (row `calendar-resync`, towards the ASKING device). No appointments: whoever
 * delivers builds the packets from its own calendar.
 */
export interface PendingCalendarResync {
  requestId: string;
  createdAt: number;
}

export const writeCalendarResyncPending = writer<PendingCalendarResync>("resync", "calendar-resync");

export function loadCalendarResyncPending(roomId: string): WithReceipt<PendingCalendarResync>[] {
  return load<PendingCalendarResync>(roomId, "resync");
}

/** One per line: the newest ask counts. `false`: nothing stored. */
export function addCalendarResyncPending(roomId: string, item: PendingCalendarResync, ack: AckId = null): boolean {
  return writeCalendarResyncPending(roomId, [...kept("resync", () => loadCalendarResyncPending(roomId)), stampReceipt(item, "calendar-resync", ack)]);
}

export function clearCalendarResyncPending(roomId: string): void {
  cleared(loadCalendarResyncPending(roomId), [], (k) => writeCalendarResyncPending(roomId, k));
}

/** Every pair room — of this device — with owed shared appointments. */
export function listCalendarResyncRooms(): string[] {
  return circleQueueRooms("resync");
}

/** Every pair room — of this device — with a waiting yes. */
export function listRestoreGrantRooms(): string[] {
  return circleQueueRooms("restore-grant");
}

/** Every pair room — of this device — with a waiting chat signal. */
export function listChatSignalRooms(): string[] {
  return Array.from(new Set(chatSignalQueues().flatMap((q) => circleQueueRooms(q))));
}

// ── The receipt operations (built on first use — the door's import cycle) ────

function lazy<T extends object>(kind: CircleReceiptKind, store: ReceiptQueueStore<T>): ReceiptQueueOps<T> {
  let ops: ReceiptQueueOps<T> | null = null;
  const real = (): ReceiptQueueOps<T> => (ops ??= receiptQueue(kind, store));
  return {
    kind,
    ...(store.mayDeliver ? { mayDeliver: (roomId: string, item: WithReceipt<T>, ack: boolean) => store.mayDeliver!(roomId, item, ack) } : {}),
    removeByAckIds: (roomId, ackIds) => real().removeByAckIds(roomId, ackIds),
    bumpAttempts: (roomId, ackId) => real().bumpAttempts(roomId, ackId),
    endTrying: (roomId, ackId, until) => real().endTrying(roomId, ackId, until),
    ensureDeadlines: (roomId, now) => real().ensureDeadlines(roomId, now),
    ensureReceiptIds: (roomId) => real().ensureReceiptIds(roomId),
    load: (roomId) => real().load(roomId),
    askIds: (roomId) => real().askIds(roomId),
    reopenEnded: (roomId, pick, now) => real().reopenEnded(roomId, pick, now),
    reopenPicked: (roomId, pick, rules, now) => real().reopenPicked(roomId, pick, rules, now),
    scan: (items, rules) => real().scan(items, rules),
    sweep: (roomId, target, rules, now) => real().sweep(roomId, target, rules, now),
    sendingsAnsweredBy: (roomId, ackIds) => real().sendingsAnsweredBy(roomId, ackIds),
  };
}

export const editReceipts = lazy<PendingEditItem>("message-edit", {
  load: loadEditPending,
  write: writeEditPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "edit"),
});
export const deleteReceipts = lazy<PendingDeleteItem>("message-delete", {
  load: loadDeletePending,
  write: writeDeletePending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "delete"),
});
export const chatClearReceipts = lazy<PendingClearItem>("chat-clear", {
  load: loadChatClearPending,
  write: writeChatClearPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "clear"),
});

export const restoreAskReceipts = lazy<PendingRestoreAsk>("history-restore-ask", {
  load: loadRestoreAskPending,
  write: writeRestoreAskPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "restore-ask"),
});
export const restoreGrantReceipts = lazy<PendingRestoreGrant>("history-restore-grant", {
  load: loadRestoreGrantPending,
  write: writeRestoreGrantPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "restore-grant"),
});

export const calendarResyncReceipts = lazy<PendingCalendarResync>("calendar-resync", {
  load: loadCalendarResyncPending,
  write: writeCalendarResyncPending,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "resync"),
});

const CHAT_SIGNAL_QUEUES: readonly ReceiptQueueOps<object>[] = [
  editReceipts, deleteReceipts, chatClearReceipts, restoreAskReceipts, restoreGrantReceipts, calendarResyncReceipts,
] as unknown as ReceiptQueueOps<object>[];

/** A receipt came back on this line — clear whichever chat signal waited for it. */
export function removeChatSignalsByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!chatSignalAckGate({ ids: ackIds.length, target: !!targetOfRoom(roomId) })) return 0;
  let n = 0;
  for (const q of CHAT_SIGNAL_QUEUES) n += q.removeByAckIds(roomId, ackIds);
  return n;
}

// Only entries WITH a receipt id can be asked for — the answer clears through
// the same path as `pkt_ack` (Card 0.69).
registerAskSource("chat-signals", (roomId) =>
  chatSignalAckGate({ ids: 1, target: !!targetOfRoom(roomId) }) ? CHAT_SIGNAL_QUEUES.flatMap((q) => q.askIds(roomId).map((id) => ({ kind: q.kind, id }))) : [],
);

// ── Once, at start: the old device-local queues into the pot ─────────────────

/**
 * The old corrections (`aregoland_edit_pending_<room>`) and the old „delete
 * for both" marks (`aregoland_pend_clear_<room>`, the core's chat list) into
 * the pot. Entries keep what they had (a move is no new sending, **S15**); a
 * room this account cannot name stays lying. Returns how many moved.
 */
export function migrateLegacyChatSignals(): number {
  let moved = moveLegacyCircleQueue(EDIT_PREFIX, editPendingKey, "edit", "message-edit");
  for (const name of listLocalKeys(CLEAR_PREFIX)) {
    const roomId = name.slice(CLEAR_PREFIX.length);
    const target = !!targetOfRoom(roomId);
    const marked = target && !!peopleAsk<boolean>("chats", { q: "hasClear", room: roomId });
    const step = chatSignalMove({ target, marked, pending: marked && hasPendingChatClear(roomId) });
    if (step === "skip") continue;
    // Laid without marks: the run gives it its deadline and receipt id
    // (`ensureDeadlines`, `ensureReceiptIds`) — at start the cards module that
    // stamps may not stand yet.
    if (step === "lay" && !writeChatClearPending(roomId, [{ at: Date.now() }])) continue;
    peopleAct("chats", { op: "unmarkClear", room: roomId });
    moved++;
  }
  return moved;
}
