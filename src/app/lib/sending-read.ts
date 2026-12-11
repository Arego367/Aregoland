/**
 * What a surface reads about the state of its sendings (Card 0.89, 0.1.68).
 *
 * The fold ({@link foldSendingState}) is pure; this file brings it what it
 * needs from the storage — the ledger, the waiting orders of the pot, the file
 * queue in IndexedDB and the person index — and nothing else. It writes
 * nothing.
 *
 * Every reader returns the moment its answer can change by the clock alone
 * (`nextChangeAt`): an order ends at its deadline without a write, and a
 * surface that only listened to events would keep the clock standing there.
 */

import { foldSendingState, type SendingOrder, type SendingState } from "@/app/lib/sending-state";
import {
  endedTargetsOf,
  answerSending, chatSending, circleSending, firstInvitationSending, firstTaskInvitationSending, invitationSending, listItemStatusPrefix,
  readSending, readSendingLedger, readSendingsWithPrefix, taskInvitationSending, taskStatusSending, withdrawalSending,
  type CircleObject, type SendingRecord, type TaskObject, type WithdrawalObject,
} from "@/app/lib/sending-ledger";
import { readCirclePending, readCirclePendingItems, type CirclePendingEntry, type CirclePendingItem } from "@/app/lib/circle-receipt-queues";
import { resolveKnownSenderName } from "@/app/lib/app-helpers";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { loadMoments } from "@/app/lib/moments";
import { loadPinboardEntries } from "@/app/lib/pinboard";
import type { CircleQueueName } from "@/app/lib/circle-receipts";
import { loadOrdersOfFamily, targetOfRoom } from "@/app/lib/delivery-queue";
import { loadAllPendingFiles, loadHistory, loadPersistedChats, pendingFileHasBytes, type PendingFile } from "@/app/lib/chats";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { heldTriesUntil, knownKind, tryingEnded, tryingEndedFor } from "@/app/lib/delivery-pipeline";
import type { CalendarEvent } from "@/app/types";
import { deliveryAsk, deliveryNum } from "@/app/lib/core/delivery-core";
import { nestHeldTargets } from "@/app/lib/nest/nest-mail-held";

function earliest(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

/*
 * 4454g: the folds of the per-object states are the core's (card 0 part
 * `delivery`, `transport::delivery::sending_read`, card 0 0.134.8) — which
 * orders belong to a Sendung, the less free of several states, the word,
 * who is ended, whether „send again" has anything. Here the stores are read
 * and handed over: the ledger records as their text, the waiting orders (with
 * the deadline the recipient's absence holds them to, card 4's answer), the
 * circle entries, the waiting files and their bytes, and which devices are
 * one person (card 4). Only what names the object travels — the core picks
 * the Sendung's own orders from that.
 */

type CoreOrder = { target: string; receipt?: string; triesUntil?: number | string; held?: number | string; kind?: string; eventId?: string; taskId?: string; listId?: string };

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const recordText = (r: SendingRecord | null | undefined): string | null => (r ? JSON.stringify(r) : null);

/** One order as the core reads it; `held` only where the caller asks for the held deadline. */
function coreOrder(o: { target: string; receipt: string; triesUntil?: number; order: unknown }, held?: number | null): CoreOrder {
  const q = (o.order ?? {}) as Record<string, unknown>;
  const out: CoreOrder = { target: o.target, receipt: o.receipt };
  if (typeof o.triesUntil === "number") out.triesUntil = deliveryNum(o.triesUntil);
  if (typeof held === "number") out.held = deliveryNum(held);
  for (const k of ["kind", "eventId", "taskId", "listId"] as const) {
    const v = str(q[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** The orders of a family that name this object in one of their id fields. */
function ordersNaming(family: "calendar" | "task", id: string): CoreOrder[] {
  return loadOrdersOfFamily(family)
    .filter((o) => {
      const q = (o.order ?? {}) as Record<string, unknown>;
      return q.eventId === id || q.taskId === id || q.listId === id;
    })
    .map((o) => coreOrder(o));
}

/** Which of these devices are one person — card 4's answer, as ordered pairs. */
function samePairs(devices: Iterable<string | null | undefined>): string[][] {
  const all = [...new Set([...devices].filter((d): d is string => !!d))];
  if (all.length < 2) return [];
  const index = buildDeliveryIndex();
  const out: string[][] = [];
  for (const a of all) for (const b of all) if (a !== b && index.sameAccount(a, b)) out.push([a, b]);
  return out;
}

function devicesOf(...records: Array<SendingRecord | null | undefined>): string[] {
  return records.flatMap((r) => (r ? [...Object.keys(r.parked ?? {}), ...Object.keys(r.reached ?? {}), ...Object.keys(r.ended ?? {})] : []));
}

/**
 * 6290 (card 0.1.68): the sign behind the time of an own chat message, beside
 * its state — „sent" (a Nest of the recipient holds it), „delivered" (a device
 * of the recipient has it; in a group `n` of `total` persons), „undeliverable"
 * (a day after sending accepted nowhere). The core decides it.
 */
export type ChatSign =
  | { kind: "sent" }
  | { kind: "delivered"; n: number; total: number }
  | { kind: "undeliverable" };

export interface ChatSendingStates {
  /** `msgId` → its state. A message without a state is not in the map. */
  states: Map<string, SendingState>;
  /** 6290: `msgId` → its sign. A message with only the time is not in the map. */
  signs: Map<string, ChatSign>;
  /**
   * The not-delivered file sendings whose bytes are gone on this device — the
   * one case in which the menu names a reason instead of „send again"
   * (1834w, 0.1.68). Recognised at the entries, never at a stored reason.
   */
  bytesGone: Set<string>;
  nextChangeAt: number | null;
}

/** Where a message of mine keeps its medium — what the chat already holds of it. */
export type SendingMediumOf = (msgId: string) => { mediaId?: string; fileData?: string } | undefined;

/**
 * The state of my own chat sendings — text and file, 1:1 and circle.
 *
 * 5743: `mediumOf` (the open chat's messages) names the medium of a file whose
 * ended orders already LEFT the queue — then no file entry is left to ask, and
 * the bytes are asked at the message's own medium instead: gone there, the
 * menu names the reason as for a waiting file.
 */
export async function readChatSendingStates(
  msgIds: readonly string[],
  now: number = Date.now(),
  mediumOf?: SendingMediumOf,
  /** 6290: when each message was sent — „Currently not deliverable" counts a day from it. */
  sentAtOf?: (msgId: string) => number | undefined,
): Promise<ChatSendingStates> {
  const states = new Map<string, SendingState>();
  const signs = new Map<string, ChatSign>();
  const bytesGone = new Set<string>();
  if (msgIds.length === 0) return { states, signs, bytesGone, nextChangeAt: null };
  const wanted = new Set(msgIds);
  // 1827: the deadline the sender sees is the held one (card 4's absence; the rule is the core's).
  const runs = (by: Record<string, number> | undefined) => Object.values(by ?? {}).reduce((a, b) => a + (b || 0), 0);
  const text = loadOrdersOfFamily("text")
    .filter((o) => wanted.has(o.receipt))
    .map((o) => coreOrder(o, heldTriesUntil(knownKind(o.kind), o.target, o.triesUntil, runs(o.attemptsBy))));
  const pending = (await loadAllPendingFiles()).filter(({ file }) => wanted.has(file.msgId));
  const files = pending.map(({ roomId, file }) => {
    const target = targetOfRoom(roomId);
    const kind = file.groupId ? "group-file" : "file";
    const held = heldTriesUntil(kind, target, file.triesUntil, file.attempts ?? 0);
    return {
      msgId: file.msgId,
      target: target ?? null,
      ...(typeof held === "number" ? { held: deliveryNum(held) } : {}),
      ended: target ? tryingEndedFor(kind, target, file.triesUntil, file.attempts ?? 0, now) : false,
    };
  });
  const ledger = readSendingLedger(); // 3948: one read for the whole fold
  const records: Record<string, string | null> = {};
  for (const m of wanted) records[m] = recordText(ledger.get(chatSending(m)));
  // 6290: which of them a Nest holds for its owner (accepted on the way) and when each was sent.
  const held = nestHeldTargets(wanted);
  const sent: Array<[string, number]> = [];
  if (sentAtOf) for (const m of wanted) { const at = sentAtOf(m); if (typeof at === "number" && Number.isFinite(at)) sent.push([m, at]); }
  const r = deliveryAsk<{ states: Array<[string, SendingState]>; signs?: Array<[string, ChatSign]>; check: Array<[string, number[]]>; nextChangeAt: number | null }>({
    q: "srState", kind: "chat", msgs: [...wanted], records, text, files, held, sent,
    same: samePairs([...text.map((o) => o.target), ...files.map((f) => f.target), ...[...wanted].flatMap((m) => devicesOf(ledger.get(chatSending(m))))]),
    now,
  });
  for (const [m, s] of r.states) states.set(m, s);
  for (const [m, sign] of r.signs ?? []) signs.set(m, sign);
  // The reason stands only where NOTHING could be sent again — the core says
  // which ended files to look at and what their bytes mean.
  for (const [m, idx] of r.check) {
    const have = await Promise.all(idx.map((i) => pendingFileHasBytes(pending[i].file)));
    if (deliveryAsk<boolean>({ q: "srBytesGone", have })) bytesGone.add(m);
  }
  if (mediumOf) {
    const checked = new Set(r.check.map(([m]) => m));
    for (const [m, state] of r.states) {
      if (state !== "not-delivered" || checked.has(m) || pending.some(({ file }) => file.msgId === m)) continue;
      const medium = mediumOf(m);
      if (!medium || !(medium.mediaId || medium.fileData)) continue;
      if (endedTargetsOf(ledger.get(chatSending(m)) ?? null).length === 0) continue;
      const have = [await pendingFileHasBytes({ ...medium, parkedHere: true })];
      if (deliveryAsk<boolean>({ q: "srBytesGone", have })) bytesGone.add(m);
    }
  }
  return { states, signs, bytesGone, nextChangeAt: r.nextChangeAt };
}

export interface InvitationState {
  state: SendingState | null;
  /**
   * 2076: the word of the line names the oldest open Sendung (0.1.68):
   * „invitation" while a first invitation is open, „change" once every invitee
   * has had one and a later version or an un-invitation is what the state is
   * about. Never which change.
   */
  word: "invitation" | "change";
  /** 2076: un-invited persons whose un-invitation ended — where „send again" goes too. */
  endedRemoved: string[];
  /**
   * The invitees whose invitation ended without a receipt — the ones „send
   * again" goes to. Never shown: the surface shows ONE line and no names
   * (0.1.68); this only decides where the resend goes, so that nobody who
   * already has it is put back on the clock.
   */
  endedInvitees: string[];
  nextChangeAt: number | null;
}

/** The state of the invitation of one of my appointments. */
export function readInvitationState(event: Pick<CalendarEvent, "id" | "invitees">, myDeviceId: string, now: number = Date.now()): InvitationState {
  const invitees = (event.invitees ?? []).map((i) => i.deviceId).filter((d): d is string => typeof d === "string");
  const record = readSending(invitationSending(event.id));
  const first = readSending(firstInvitationSending(event.id));
  const removal = readSending(withdrawalSending("event", event.id));
  const calendar = ordersNaming("calendar", event.id);
  return deliveryAsk<InvitationState>({
    q: "srState", kind: "invitation", id: event.id, invitees, me: myDeviceId,
    record: recordText(record), first: recordText(first), removal: recordText(removal), calendar,
    same: samePairs([...invitees, ...calendar.map((o) => o.target), ...devicesOf(record, first, removal)]),
    now,
  });
}

export interface WithdrawalState {
  state: SendingState | null;
  /** The targets whose withdrawal ended — where „send again" goes. Never shown. */
  endedTargets: string[];
  /** How many targets it was ever parked for (0 = this device never sent it). */
  recipients: number;
  nextChangeAt: number | null;
}

/**
 * 2076: the state of a withdrawal of mine — a cancelled or un-invited
 * appointment, a withdrawn task or task list. Folded like an answer: the
 * targets are the ones the ledger saw parked.
 */
export function readWithdrawalState(object: WithdrawalObject, id: string, now: number = Date.now()): WithdrawalState {
  const record = readSending(withdrawalSending(object, id));
  const orders = ordersNaming(object === "event" ? "calendar" : "task", id);
  return deliveryAsk<WithdrawalState>({
    q: "srState", kind: "withdrawal", object, id, record: recordText(record), orders,
    same: samePairs([...orders.map((o) => o.target), ...devicesOf(record)]), now,
  });
}

export interface TaskSendingState {
  state: SendingState | null;
  /** „invitation" while a member's first invitation is open, „change" once something later is what the state is about. Never which change. */
  word: "invitation" | "change";
  /**
   * Is there anything „Erneut senden" can send again — an order of this task
   * whose trying ended? Never shown; it only decides whether the button stands.
   */
  hasEnded: boolean;
  nextChangeAt: number | null;
}

/**
 * 2786e: may this ended order of a task's or a list's line go out again? An
 * invitation or a state only to somebody who is still a member, an
 * un-invitation only to somebody who still is not — a member taken out since
 * must not be invited back by „Erneut senden", and one taken back in must not
 * receive a stale un-invitation. Same person counts (another device of theirs).
 * The rule is the core's (4454g); `samePerson` is asked over these devices.
 */
export function taskOrderFitsMembers(
  object: TaskObject,
  kind: unknown,
  target: string,
  members: readonly string[],
  samePerson: (a: string, b: string) => boolean,
): boolean {
  const same: string[][] = [];
  for (const m of members) {
    if (m && target && m !== target) {
      if (samePerson(m, target)) same.push([m, target]);
    }
  }
  return deliveryAsk<boolean>({ q: "srFits", object, kind: str(kind) ?? null, target, members: [...members], same });
}

/**
 * 2755 (0.1.68): the state of the line above the member picker of one of my
 * tasks or task lists. It folds EVERY Sendung of that object — the invitation
 * in its current version, the states it sends on (for a list: each entry's),
 * and the un-invitations of removed members. Any X → X, else any Uhr → Uhr,
 * else the Haken; a part this device knows nothing about does not hold the
 * other back. The appointment line's twin ({@link readInvitationState}).
 */
export function readTaskSendingState(
  object: TaskObject,
  id: string,
  members: readonly string[],
  myDeviceId: string,
  now: number = Date.now(),
): TaskSendingState {
  const task = ordersNaming("task", id);
  const invite = readSending(taskInvitationSending(object, id));
  const first = readSending(firstTaskInvitationSending(object, id));
  const removal = readSending(withdrawalSending(object, id));
  // The states it sends on: one record for a task, one per entry for a list.
  const prefix = object === "task" ? "" : listItemStatusPrefix(id);
  const status = object === "task"
    ? [readSending(taskStatusSending(id))].filter((r): r is SendingRecord => r !== null)
    : readSendingsWithPrefix(prefix);
  return deliveryAsk<TaskSendingState>({
    q: "srState", kind: "task", object, id, members: [...members], me: myDeviceId, task,
    invite: recordText(invite), first: recordText(first), status: status.map((r) => JSON.stringify(r)), prefix, removal: recordText(removal),
    same: samePairs([...members, ...task.map((o) => o.target), ...devicesOf(invite, first, removal, ...status)]),
    now,
  });
}

export interface CircleGroupStates {
  /**
   * Group → the less free state of my Sendungen into it that still lie here —
   * only Uhr or X: once everything arrived the row goes instead of reporting
   * „Zugestellt" (0.1.68, the row above the group list).
   */
  states: Map<string, "in-delivery" | "not-delivered">;
  nextChangeAt: number | null;
}

function circleRows(entries: readonly CirclePendingEntry[]) {
  return entries.map((e) => ({ groupId: e.groupId ?? null, key: e.key, target: e.target, ...(typeof e.triesUntil === "number" ? { triesUntil: deliveryNum(e.triesUntil) } : {}) }));
}

/**
 * 2754 (0.1.68): the row above the group list — every Sendung of mine into a
 * group that still lies here: the timeline, the six areas, the moments with
 * their hearts, comments and withdrawals. Folded per Sendung (device → person),
 * then per group: any X → X, otherwise any Uhr → Uhr. Never which sort, never
 * which human, never a count (**P9**).
 */
export function readCircleGroupStates(now: number = Date.now()): CircleGroupStates {
  const entries = readCirclePending().filter((e) => e.groupId);
  if (entries.length === 0) return { states: new Map(), nextChangeAt: null };
  const r = deliveryAsk<{ states: Array<[string, "in-delivery" | "not-delivered"]>; nextChangeAt: number | null }>({
    q: "srState", kind: "circleGroups", circle: circleRows(entries), same: samePairs(entries.map((e) => e.target)), now,
  });
  return { states: new Map(r.states), nextChangeAt: r.nextChangeAt };
}

export interface CircleObjectState {
  state: SendingState | null;
  /** Is there anything „Erneut senden" can send again? Never shown. */
  hasEnded: boolean;
  nextChangeAt: number | null;
}

/**
 * 2754 (0.1.68): the line at a circle object I sent — a moment in its full
 * view, a pinboard entry, a bring list, a poll, a timetable, an expense, a
 * budget line. All three states: the ledger knows which member devices it was
 * parked for and which acknowledged; the queue knows what still tries. Before
 * this device sent it, nothing.
 */
export function readCircleObjectState(object: CircleObject, id: string, now: number = Date.now()): CircleObjectState {
  const sending = circleSending(object, id);
  const record = readSending(sending);
  const entries = readCirclePending().filter((e) => e.key === sending);
  return deliveryAsk<CircleObjectState>({
    q: "srState", kind: "circleObject", sending, record: recordText(record), circle: circleRows(entries),
    same: samePairs([...entries.map((e) => e.target), ...devicesOf(record)]), now,
  });
}

/** The state of my answer to an invitation. `null` before the first answer. */
export function readAnswerState(eventId: string, now: number = Date.now()): { state: SendingState | null; nextChangeAt: number | null } {
  const record = readSending(answerSending(eventId));
  const calendar = ordersNaming("calendar", eventId);
  return deliveryAsk<{ state: SendingState | null; nextChangeAt: number | null }>({
    q: "srState", kind: "answer", id: eventId, record: recordText(record), calendar,
    same: samePairs([...calendar.map((o) => o.target), ...devicesOf(record)]), now,
  });
}

/**
 * The 1:1 chats in which a sending of mine is not delivered — the people list
 * shows „Nicht zugestellt" there (0.1.68). Only while that sending is the
 * newest thing in the chat: any message since, theirs or mine, goes first (4112).
 *
 * Only an ENDED order can make a sending not delivered, so only chats with an
 * ended order are folded at all — the list stays cheap for everybody else.
 *
 * 4454bi: the rows are the core's (card 0 part `delivery`,
 * `transport::delivery::undelivered`) — which sendings are candidates, the
 * chat each belongs to, whether it still is the chat's newest, a task
 * invitation's „a message since". Here the stores are read: the orders, the
 * files, the ledger's records, the chat list, the newest message of the chats
 * the core names, which devices are one person.
 */
export async function readUndeliveredChats(now: number = Date.now()): Promise<{ chatIds: Set<string>; nextChangeAt: number | null }> {
  const messages = await readUndeliveredMessageChats(now);
  // 2754 (0.1.68): a task invitation is a Sendung to these humans too, and the
  // row already counts „any Sendung in this chat".
  const tasks = readUndeliveredTaskInvitationChats(now);
  for (const id of tasks.chatIds) messages.chatIds.add(id);
  return { chatIds: messages.chatIds, nextChangeAt: earliest(messages.nextChangeAt, tasks.nextChangeAt) };
}

/** Which of these devices are one person — a device with itself too (`sameAccount`). */
function samePairsWithSelf(devices: Iterable<string | null | undefined>): string[][] {
  const all = [...new Set([...devices].filter((d): d is string => !!d))];
  if (all.length === 0) return [];
  const index = buildDeliveryIndex();
  const out: string[][] = [];
  for (const a of all) for (const b of all) if (index.sameAccount(a, b)) out.push([a, b]);
  return out;
}

const n = (v: unknown) => (typeof v === "number" ? deliveryNum(v) : null);

/**
 * 2754 (0.1.68): the 1:1 chats with somebody my task or task-list invitation
 * did not reach. Not for a chat with any message since, theirs or mine (4112):
 * it goes first. An order has no place in the history, so „since" is read off
 * the chat itself — its last message came after the order was queued.
 */
function readUndeliveredTaskInvitationChats(now: number): { chatIds: Set<string>; nextChangeAt: number | null } {
  const orders = loadOrdersOfFamily("task").map((o) => {
    const q = (o.order ?? {}) as Record<string, unknown>;
    return { target: o.target, triesUntil: n(o.triesUntil), queuedAt: str(o.queuedAt) ?? null, kind: str(q.kind) ?? null, taskId: str(q.taskId) ?? null, listId: str(q.listId) ?? null };
  });
  const records = [...readSendingsWithPrefix("task-invite:"), ...readSendingsWithPrefix("list-invite:")];
  const chats = loadPersistedChats().filter((c) => !c.isGroup);
  const plan = deliveryAsk<{ checks: Array<{ chat: string; left: boolean; markedAt?: number | string; queuedAt?: number | string; sortKey?: number | string }>; nextChangeAt: number | null }>({
    q: "srRows", part: "taskChecks", orders, records: records.map((r) => JSON.stringify(r)),
    chats: chats.map((c) => ({ id: c.id, sortKey: n(c.sortKey) })),
    same: samePairsWithSelf([...chats.map((c) => c.id), ...orders.map((o) => o.target), ...devicesOf(...records)]), now,
  });
  if (plan.checks.length === 0) return { chatIds: new Set(), nextChangeAt: plan.nextChangeAt };
  const rooms = new Map(chats.map((c) => [c.id, c.roomId]));
  const checks = plan.checks.map((check) => {
    const last = loadHistory(rooms.get(check.chat) ?? "").at(-1);
    return { check, last: last ? { theirs: last.sender === "them", ...(typeof last.at === "number" ? { at: last.at } : {}) } : null };
  });
  return { chatIds: new Set(deliveryAsk<string[]>({ q: "srRows", part: "taskPick", checks })), nextChangeAt: plan.nextChangeAt };
}

async function readUndeliveredMessageChats(now: number): Promise<{ chatIds: Set<string>; nextChangeAt: number | null }> {
  const text = loadOrdersOfFamily("text").map((o) => ({ msg: o.receipt, group: !!(o.order as { groupId?: string } | null)?.groupId, triesUntil: n(o.triesUntil), target: o.target }));
  const pending = await loadAllPendingFiles();
  const files = pending.map(({ roomId, file }) => ({ msg: file.msgId, group: !!file.groupId, triesUntil: n(file.triesUntil), target: targetOfRoom(roomId) ?? null }));
  // 3644: sendings whose ended order already left the queue — their mark stands in the ledger.
  const records = readSendingsWithPrefix("chat:");
  const c = deliveryAsk<{ msgs: string[]; left: Array<[string, string[]]>; nextChangeAt: number | null }>({
    q: "srRows", part: "msgCandidates", text, files, records: records.map((r) => JSON.stringify(r)), now,
  });
  if (c.msgs.length === 0) return { chatIds: new Set(), nextChangeAt: c.nextChangeAt };
  const { states } = await readChatSendingStates(c.msgs, now);
  const undelivered = [...states].filter(([, s]) => s === "not-delivered").map(([id]) => id);
  if (undelivered.length === 0) return { chatIds: new Set(), nextChangeAt: c.nextChangeAt };
  const chats = loadPersistedChats().filter((x) => !x.isGroup);
  const pairs = deliveryAsk<Array<[string, string]>>({
    q: "srRows", part: "msgChats", undelivered, text, files, left: c.left, chats: chats.map((x) => x.id),
    same: samePairsWithSelf([...chats.map((x) => x.id), ...text.map((t) => t.target), ...files.map((f) => f.target), ...c.left.flatMap(([, ts]) => ts)]),
  });
  const rooms = new Map(chats.map((x) => [x.id, x.roomId]));
  const placed = pairs.map(([msg, chat]) => {
    const history = loadHistory(rooms.get(chat) ?? "");
    return { msg, chat, at: history.findIndex((m) => m.id === msg), len: history.length };
  });
  return { chatIds: new Set(deliveryAsk<string[]>({ q: "srRows", part: "msgPick", pairs: placed })), nextChangeAt: c.nextChangeAt };
}

/**
 * The declined invitations whose answer is still on its way or did not arrive
 * — they stay visible (0.1.68): an invitation that vanished at the tap would be
 * exactly the declined one nobody ever learns about. Only once the answer is
 * delivered may it go. Which ones, and in which order, is the core's (4454bi).
 */
export function readDeclinedAnswersOnTheirWay(
  declinedEventIds: readonly string[],
  now: number = Date.now(),
): { eventIds: string[]; nextChangeAt: number | null } {
  const answers = declinedEventIds.map((id) => {
    const read = readAnswerState(id, now);
    return { id, state: read.state, nextChangeAt: n(read.nextChangeAt) };
  });
  return deliveryAsk<{ eventIds: string[]; nextChangeAt: number | null }>({ q: "srRows", part: "declined", answers });
}

// ── 4393: the lines of the row above the group list ─────────────────────────
/*
 * 4393 (0.1.68 „It says what did not arrive and to whom"; Aras 4393c/s, draft
 * `Kreis-Zeile-Was-Wem-4393.html`): the lines under „Nicht zugestellt" in the
 * row above the group list — one per not-delivered Sendung of mine into the
 * group, „‹what› · an ‹first names›".
 *
 * WHAT comes from the waiting entry itself (the queue carries the object): its
 * kind and its own title or date on this device. WHOM are the persons whose
 * devices did not acknowledge it — devices folded to persons (card 4's
 * delivery index), a person counts once all of its devices' trying ended.
 * Names are first names from this device's contacts, else the group's member
 * list; nothing comes from the wire.
 *
 * The fold per Sendung is the row's own ({@link readCircleGroupStates}): a
 * Sendung stands here exactly when it makes the row's X.
 */

type T = (key: string, vars?: Record<string, string | number>) => string;

export interface CircleSendingLine {
  /** The Sendung (`groupId|key`) — stable across reads, a React key. */
  id: string;
  what: string;
  /** First names, one per person, in the order the entries lie. */
  names: string[];
}

/** „05.11." from a stamp; `null` when it does not read. */
export function dayMonth(stamp: unknown): string | null {
  if (typeof stamp !== "string") return null;
  const t = Date.parse(stamp);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.`;
}


export interface WhatLookups {
  /** The moment's „TT.MM." by its id, from this device's feed. */
  momentDay(momentId: string): string | null;
  /** The pinboard entry's text whose photo an attachment carries. */
  pinboardOfAttachment(groupId: string | null, attachmentId: string): string | null;
}

/** What one waiting entry is, in the row's words (0.1.68 label list). Pure. */
export function circleSendingWhat(queue: CircleQueueName, item: object, look: WhatLookups, t: T, groupId: string | null = null): string {
  // 4454bl: which field is the title, folded and cut, is the core's; the words and the day are the screen's.
  const w = deliveryAsk<{ title: string | null; stamp: string | null; momentId: string | null; attachmentId: string | null }>({
    q: "srRows", part: "kreisWhat", queue, item: JSON.stringify(item ?? null) ?? "null",
  });
  switch (queue) {
    case "moment": {
      const day = dayMonth(w.stamp) ?? (w.momentId !== null ? look.momentDay(w.momentId) : null);
      return day ? t("kreis.sendingLineMoment", { date: day }) : t("kreis.sendingLineMomentBare");
    }
    case "pinboard":
      return w.title ? t("kreis.sendingLinePinboard", { title: w.title }) : t("kreis.sendingLinePinboardBare");
    case "attachment": {
      const title = w.attachmentId !== null ? look.pinboardOfAttachment(groupId, w.attachmentId) : null;
      return title ? t("kreis.sendingLinePinboard", { title }) : t("kreis.sendingLinePinboardBare");
    }
    case "bring": return w.title ? t("kreis.sendingLineBring", { title: w.title }) : t("kreis.sendingLineBringBare");
    case "food": return w.title ? t("kreis.sendingLineFood", { title: w.title }) : t("kreis.sendingLineFoodBare");
    case "meal": return w.title ? t("kreis.sendingLineMeal", { title: w.title }) : t("kreis.sendingLineMealBare");
    case "poll": return w.title ? t("kreis.sendingLinePoll", { title: w.title }) : t("kreis.sendingLinePollBare");
    case "timetable": return t("kreis.sendingLineTimetable");
    case "cost": return w.title ? t("kreis.sendingLineCost", { title: w.title }) : t("kreis.sendingLineCostBare");
    case "budget": return t("kreis.sendingLineBudget");
    case "areas": return t("kreis.sendingLineAreas");
    case "timeline": return t("kreis.sendingLineTimeline");
  }
}

/** „Karin" · „Karin und Emma" · „Karin, Emma und Mia" · „Karin, Emma und 2 weitere". Pure. */
export function circleSendingNames(names: readonly string[], t: T): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return t("kreis.sendingNamesTwo", { a: names[0], b: names[1] });
  if (names.length === 3) return t("kreis.sendingNamesThree", { a: names[0], b: names[1], c: names[2] });
  return t("kreis.sendingNamesMore", { a: names[0], b: names[1], count: names.length - 2 });
}


/**
 * The lines of one group's row, oldest Sendung first. Empty when nothing of
 * mine into it ended — then the row shows no X either.
 */
export function readCircleGroupLines(groupId: string, t: T, now: number = Date.now()): CircleSendingLine[] {
  if (!groupId) return [];
  const entries = readCirclePendingItems().filter((e) => e.groupId === groupId);
  if (entries.length === 0) return [];
  // 4454bl: which Sendungen stand, whom and by which name is the core's; here the
  // stores are read — the known names (card 4), the members (card 11), who is one person.
  const devices = [...new Set(entries.map((e) => e.target))];
  const members = loadGroupMembers(groupId);
  const known = Object.fromEntries(devices.map((d) => [d, resolveKnownSenderName(d)]));
  const lines = deliveryAsk<Array<{ key: string; first: number; names: Array<string | null> }>>({
    q: "srRows", part: "kreisLines",
    entries: entries.map((e) => ({ key: e.key, target: e.target, ...(typeof e.triesUntil === "number" ? { triesUntil: deliveryNum(e.triesUntil) } : {}) })),
    known, members: members.map((m) => ({ deviceId: m.deviceId, displayName: typeof m.displayName === "string" ? m.displayName : null })),
    same: samePairsWithSelf([...devices, ...members.map((m) => m.deviceId)]), now,
  });
  let moments: Map<string, string | null> | null = null;
  const look: WhatLookups = {
    momentDay: (id) => {
      moments ??= new Map(loadMoments().map((m) => [m.id, dayMonth(m.createdAt)] as const));
      return moments.get(id) ?? null;
    },
    pinboardOfAttachment: (g, attachmentId) => {
      if (!g) return null;
      const entry = loadPinboardEntries(g).find((p) => p.photoId === attachmentId);
      return entry ? deliveryAsk<string | null>({ q: "srRows", part: "kreisTitle", entry: JSON.stringify({ text: entry.text, link: entry.link }) }) : null;
    },
  };
  // The word for a member where the core found no name; each once, as the core counted.
  return lines.map((l) => {
    const names: string[] = [];
    for (const n of l.names.map((x) => x ?? t("kreis.sendingNameMember"))) if (!names.includes(n)) names.push(n);
    const e = entries[l.first];
    return { id: `${groupId}|${l.key}`, what: circleSendingWhat(e.queue, e.item, look, t, groupId), names };
  });
}
