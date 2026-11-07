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

function earliest(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

export interface ChatSendingStates {
  /** `msgId` → its state. A message without a state is not in the map. */
  states: Map<string, SendingState>;
  /**
   * The not-delivered file sendings whose bytes are gone on this device — the
   * one case in which the menu names a reason instead of „send again"
   * (1834w, 0.1.68). Recognised at the entries, never at a stored reason.
   */
  bytesGone: Set<string>;
  nextChangeAt: number | null;
}

/** The state of my own chat sendings — text and file, 1:1 and circle. */
export async function readChatSendingStates(msgIds: readonly string[], now: number = Date.now()): Promise<ChatSendingStates> {
  const states = new Map<string, SendingState>();
  const bytesGone = new Set<string>();
  let nextChangeAt: number | null = null;
  if (msgIds.length === 0) return { states, bytesGone, nextChangeAt };

  const wanted = new Set(msgIds);
  const orders = new Map<string, SendingOrder[]>();
  const add = (msgId: string, o: SendingOrder) => {
    const list = orders.get(msgId);
    if (list) list.push(o); else orders.set(msgId, [o]);
  };
  // 1827: the deadline the sender sees is the held one — a text or file to a
  // contact whose absence I carry keeps its clock while the absence lasts.
  const runs = (by: Record<string, number> | undefined) => Object.values(by ?? {}).reduce((a, b) => a + (b || 0), 0);
  for (const o of loadOrdersOfFamily("text")) {
    if (wanted.has(o.receipt)) add(o.receipt, { target: o.target, triesUntil: heldTriesUntil(knownKind(o.kind), o.target, o.triesUntil, runs(o.attemptsBy)) ?? undefined });
  }
  const files = new Map<string, PendingFile[]>();
  const fileTargets = new Map<PendingFile, string>();
  for (const { roomId, file } of await loadAllPendingFiles()) {
    if (!wanted.has(file.msgId)) continue;
    const target = targetOfRoom(roomId);
    if (!target) continue;
    fileTargets.set(file, target);
    add(file.msgId, { target, triesUntil: heldTriesUntil(file.groupId ? "group-file" : "file", target, file.triesUntil, file.attempts ?? 0) ?? undefined });
    const list = files.get(file.msgId);
    if (list) list.push(file); else files.set(file.msgId, [file]);
  }

  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => (index ??= buildDeliveryIndex()).sameAccount(a, b);

  const ledger = readSendingLedger(); // 3948: one read for the whole fold
  for (const msgId of wanted) {
    const record = ledger.get(chatSending(msgId)) ?? null;
    const mine = orders.get(msgId) ?? [];
    if (!record && mine.length === 0) continue;
    const fold = foldSendingState({
      recipients: Object.keys(record?.parked ?? {}),
      parked: record?.parked ?? {},
      reached: record?.reached ?? {},
      ended: record?.ended ?? {},
      done: record?.done === true,
      orders: mine,
      samePerson,
      now,
    });
    nextChangeAt = earliest(nextChangeAt, fold.nextChangeAt);
    if (!fold.state) continue;
    states.set(msgId, fold.state);
    if (fold.state !== "not-delivered") continue;
    // The reason stands only where NOTHING could be sent again: every ended
    // file entry of this sending has lost its bytes. One entry that still has
    // them makes „send again" a real action.
    const ended = (files.get(msgId) ?? []).filter((f) => {
      const target = fileTargets.get(f);
      return tryingEndedFor(f.groupId ? "group-file" : "file", target, f.triesUntil, f.attempts ?? 0, now);
    });
    if (ended.length === 0) continue;
    const haveBytes = await Promise.all(ended.map((f) => pendingFileHasBytes(f)));
    if (haveBytes.every((b) => !b)) bytesGone.add(msgId);
  }
  return { states, bytesGone, nextChangeAt };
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
  const invitees = (event.invitees ?? []).map((i) => i.deviceId).filter((id) => !!id && id !== myDeviceId);
  const removal = readWithdrawalState("event", event.id, now);
  if (invitees.length === 0 && !removal.state) return { state: null, word: "invitation", endedInvitees: [], endedRemoved: [], nextChangeAt: null };
  const record = readSending(invitationSending(event.id));
  const orders: SendingOrder[] = loadOrdersOfFamily("calendar")
    .filter((o) => {
      const q = o.order as { kind?: string; eventId?: string };
      return q?.kind === "invite" && q.eventId === event.id;
    })
    .map((o) => ({ target: o.target, triesUntil: o.triesUntil }));
  const index = buildDeliveryIndex();
  const base = {
    parked: record?.parked ?? {},
    reached: record?.reached ?? {},
    ended: record?.ended ?? {},
    orders,
    samePerson: (a: string, b: string) => index.sameAccount(a, b),
    now,
  };
  const fold = invitees.length > 0 ? foldSendingState({ ...base, recipients: invitees }) : { state: null, nextChangeAt: null };
  const endedInvitees = fold.state === "not-delivered"
    ? invitees.filter((id) => foldSendingState({ ...base, recipients: [id] }).state === "not-delivered")
    : [];
  // 2076: the line folds EVERY Sendung of this appointment — the invitation in
  // its current version and the un-invitations. Any X → X, else any Uhr → Uhr;
  // a part this device knows nothing about does not hold the other back.
  const state = combineStates([fold.state, removal.state]);
  // The word: „Einladung" while an invitee's FIRST invitation is still open;
  // otherwise „Änderung" if a later version or an un-invitation was sent. An
  // appointment from before this record existed has no first entries and keeps
  // the word it always had.
  const first = readSending(firstInvitationSending(event.id));
  const firstOpen = invitees.some((id) => {
    const r = first?.parked[id];
    if (r === undefined) return false;
    const group = invitees.filter((d) => d === id || index.sameAccount(d, id));
    return !group.some((d) => first?.parked[d] !== undefined && first?.reached[d] === first?.parked[d]);
  });
  const changed = removal.recipients > 0
    || invitees.some((id) => first?.parked[id] !== undefined && record?.parked[id] !== undefined && record.parked[id] !== first.parked[id]);
  return {
    state,
    word: !firstOpen && changed ? "change" : "invitation",
    endedInvitees,
    endedRemoved: removal.endedTargets,
    nextChangeAt: earliest(fold.nextChangeAt, removal.nextChangeAt),
  };
}

/** 2076: the less free of several states — X before Uhr before Haken; unknown parts do not count. */
function combineStates(states: ReadonlyArray<SendingState | null>): SendingState | null {
  const known = states.filter((x): x is SendingState => x !== null);
  if (known.length === 0) return null;
  if (known.includes("not-delivered")) return "not-delivered";
  if (known.includes("in-delivery")) return "in-delivery";
  return "delivered";
}

export interface WithdrawalState {
  state: SendingState | null;
  /** The targets whose withdrawal ended — where „send again" goes. Never shown. */
  endedTargets: string[];
  /** How many targets it was ever parked for (0 = this device never sent it). */
  recipients: number;
  nextChangeAt: number | null;
}

/** The queue, the order kind and the key field of each withdrawal. */
const WITHDRAWAL_ORDER: Record<WithdrawalObject, { family: "calendar" | "task"; kind: string; key: "eventId" | "taskId" | "listId" }> = {
  event: { family: "calendar", kind: "invite_cancel", key: "eventId" },
  task: { family: "task", kind: "task_invite_revoke", key: "taskId" },
  "task-list": { family: "task", kind: "task_list_invite_revoke", key: "listId" },
};

/**
 * 2076: the state of a withdrawal of mine — a cancelled or un-invited
 * appointment, a withdrawn task or task list. Folded like an answer: the
 * targets are the ones the ledger saw parked.
 */
export function readWithdrawalState(object: WithdrawalObject, id: string, now: number = Date.now()): WithdrawalState {
  const record = readSending(withdrawalSending(object, id));
  const spec = WITHDRAWAL_ORDER[object];
  const mine = loadOrdersOfFamily(spec.family).filter((o) => {
    const q = o.order as Record<string, unknown>;
    return q?.kind === spec.kind && q[spec.key] === id;
  });
  const recipients = Object.keys(record?.parked ?? {});
  if (!record && mine.length === 0) return { state: null, endedTargets: [], recipients: 0, nextChangeAt: null };
  const orders: SendingOrder[] = mine.map((o) => ({ target: o.target, triesUntil: o.triesUntil }));
  const index = buildDeliveryIndex();
  const base = {
    parked: record?.parked ?? {},
    reached: record?.reached ?? {},
    ended: record?.ended ?? {},
    orders,
    samePerson: (a: string, b: string) => index.sameAccount(a, b),
    now,
  };
  const fold = foldSendingState({ ...base, recipients });
  const endedTargets = fold.state === "not-delivered"
    ? recipients.filter((t) => foldSendingState({ ...base, recipients: [t] }).state === "not-delivered")
    : [];
  return { state: fold.state, endedTargets, recipients: recipients.length, nextChangeAt: fold.nextChangeAt };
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
 */
export function taskOrderFitsMembers(
  object: TaskObject,
  kind: unknown,
  target: string,
  members: readonly string[],
  samePerson: (a: string, b: string) => boolean,
): boolean {
  const isMember = members.some((m) => m === target || samePerson(m, target));
  return kind === TASK_ORDER_KINDS[object].revoke ? !isMember : isMember;
}

/** The orders of a task's or a list's Sendungen that still lie here, and the field that names the object. */
const TASK_ORDER_KINDS: Record<TaskObject, { key: "taskId" | "listId"; invite: string; sentOn: string; revoke: string }> = {
  task: { key: "taskId", invite: "task_invite", sentOn: "task_status_update", revoke: "task_invite_revoke" },
  "task-list": { key: "listId", invite: "task_list_invite", sentOn: "task_list_item_status", revoke: "task_list_invite_revoke" },
};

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
  const spec = TASK_ORDER_KINDS[object];
  const invitees = members.filter((d) => !!d && d !== myDeviceId);
  const removal = readWithdrawalState(object, id, now);
  const folded = new Set([spec.invite, spec.sentOn, spec.revoke]);
  const mine = loadOrdersOfFamily("task").filter((o) => {
    const q = o.order as Record<string, unknown>;
    return q?.[spec.key] === id && folded.has(q.kind as string);
  });
  const ordersOf = (kind: string, match: (q: Record<string, unknown>) => boolean = () => true): SendingOrder[] =>
    mine
      .filter((o) => {
        const q = o.order as Record<string, unknown>;
        return q?.kind === kind && match(q);
      })
      .map((o) => ({ target: o.target, triesUntil: o.triesUntil }));
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => (index ??= buildDeliveryIndex()).sameAccount(a, b);
  const foldRecord = (record: SendingRecord | null, orders: SendingOrder[], recipients: readonly string[]) =>
    foldSendingState({ recipients, parked: record?.parked ?? {}, reached: record?.reached ?? {},
      ended: record?.ended ?? {}, orders, samePerson, now });

  const invite = readSending(taskInvitationSending(object, id));
  const inviteFold = invitees.length > 0 ? foldRecord(invite, ordersOf(spec.invite), invitees) : { state: null, nextChangeAt: null };

  // The states it sends on: one record for a task, one per entry for a list.
  const statusRecords = object === "task"
    ? [readSending(taskStatusSending(id))].filter((r): r is SendingRecord => r !== null)
    : readSendingsWithPrefix(listItemStatusPrefix(id));
  const statusFolds = statusRecords.map((r) => {
    const entry = object === "task" ? null : r.id.slice(listItemStatusPrefix(id).length);
    return foldRecord(r, ordersOf(spec.sentOn, (q) => entry === null || q.taskId === entry), Object.keys(r.parked));
  });

  const state = combineStates([inviteFold.state, removal.state, ...statusFolds.map((f) => f.state)]);
  let nextChangeAt = earliest(inviteFold.nextChangeAt, removal.nextChangeAt);
  for (const f of statusFolds) nextChangeAt = earliest(nextChangeAt, f.nextChangeAt);

  // The word, as at the appointment: „Einladung" while a member's FIRST
  // invitation is still open; otherwise „Änderung" if anything later was sent
  // — a new version, a state, an un-invitation. A task from before the first
  // record existed keeps the word it always had (**S15**).
  const first = readSending(firstTaskInvitationSending(object, id));
  const firstOpen = invitees.some((d) => {
    if (first?.parked[d] === undefined) return false;
    const group = invitees.filter((x) => x === d || samePerson(x, d));
    return !group.some((x) => first?.parked[x] !== undefined && first?.reached[x] === first?.parked[x]);
  });
  const changed = removal.recipients > 0
    || statusRecords.some((r) => Object.keys(r.parked).length > 0)
    || invitees.some((d) => first?.parked[d] !== undefined && invite?.parked[d] !== undefined && invite.parked[d] !== first.parked[d]);
  return {
    state,
    word: !firstOpen && changed ? "change" : "invitation",
    hasEnded: state === "not-delivered" && (mine.some((o) => tryingEnded(o.triesUntil, now)
      && taskOrderFitsMembers(object, (o.order as Record<string, unknown>)?.kind, o.target, members, samePerson))
      // 3644: or its order already left the queue — „Erneut senden“ sends the object anew.
      || [invite, ...statusRecords].some((r) => endedTargetsOf(r).some((t) => members.some((m) => m === t || samePerson(m, t))))),
    nextChangeAt,
  };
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

/**
 * 2754 (0.1.68): the row above the group list — every Sendung of mine into a
 * group that still lies here: the timeline, the six areas, the moments with
 * their hearts, comments and withdrawals. Folded per Sendung (device → person),
 * then per group: any X → X, otherwise any Uhr → Uhr. Never which sort, never
 * which human, never a count (**P9**).
 */
export function readCircleGroupStates(now: number = Date.now()): CircleGroupStates {
  const states = new Map<string, "in-delivery" | "not-delivered">();
  let nextChangeAt: number | null = null;
  const bySending = new Map<string, { groupId: string; entries: CirclePendingEntry[] }>();
  for (const e of readCirclePending()) {
    if (!e.groupId) continue;
    const id = `${e.groupId}|${e.key}`;
    const slot = bySending.get(id);
    if (slot) slot.entries.push(e); else bySending.set(id, { groupId: e.groupId, entries: [e] });
  }
  if (bySending.size === 0) return { states, nextChangeAt };
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => (index ??= buildDeliveryIndex()).sameAccount(a, b);
  for (const { groupId, entries } of bySending.values()) {
    // Unrecorded on purpose: the queue alone can say Uhr or X, never the Haken.
    const fold = foldSendingState({
      recipients: [], parked: {}, reached: {},
      orders: entries.map((e) => ({ target: e.target, triesUntil: e.triesUntil })),
      samePerson, now,
    });
    nextChangeAt = earliest(nextChangeAt, fold.nextChangeAt);
    if (fold.state === "not-delivered") states.set(groupId, "not-delivered");
    else if (fold.state === "in-delivery" && !states.has(groupId)) states.set(groupId, "in-delivery");
  }
  return { states, nextChangeAt };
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
  const orders: SendingOrder[] = readCirclePending()
    .filter((e) => e.key === sending)
    .map((e) => ({ target: e.target, triesUntil: e.triesUntil }));
  if (!record && orders.length === 0) return { state: null, hasEnded: false, nextChangeAt: null };
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const fold = foldSendingState({
    recipients: Object.keys(record?.parked ?? {}),
    parked: record?.parked ?? {},
    reached: record?.reached ?? {},
    ended: record?.ended ?? {},
    orders,
    samePerson: (a, b) => (index ??= buildDeliveryIndex()).sameAccount(a, b),
    now,
  });
  return {
    state: fold.state,
    hasEnded: fold.state === "not-delivered" && orders.some((o) => tryingEnded(o.triesUntil, now)),
    nextChangeAt: fold.nextChangeAt,
  };
}

/** The state of my answer to an invitation. `null` before the first answer. */
export function readAnswerState(eventId: string, now: number = Date.now()): { state: SendingState | null; nextChangeAt: number | null } {
  const record = readSending(answerSending(eventId));
  const orders: SendingOrder[] = loadOrdersOfFamily("calendar")
    .filter((o) => {
      const q = o.order as { kind?: string; eventId?: string };
      return q?.kind === "rsvp" && q.eventId === eventId;
    })
    .map((o) => ({ target: o.target, triesUntil: o.triesUntil }));
  if (!record && orders.length === 0) return { state: null, nextChangeAt: null };
  const index = buildDeliveryIndex();
  const fold = foldSendingState({
    recipients: Object.keys(record?.parked ?? {}),
    parked: record?.parked ?? {},
    reached: record?.reached ?? {},
    ended: record?.ended ?? {},
    orders,
    samePerson: (a, b) => index.sameAccount(a, b),
    now,
  });
  return fold;
}

/**
 * The 1:1 chats in which a sending of mine is not delivered — the people list
 * shows „Nicht zugestellt" there (0.1.68). Only while that sending is the
 * newest thing in the chat: any message since, theirs or mine, goes first (4112).
 *
 * Only an ENDED order can make a sending not delivered, so only chats with an
 * ended order are folded at all — the list stays cheap for everybody else.
 */
export async function readUndeliveredChats(now: number = Date.now()): Promise<{ chatIds: Set<string>; nextChangeAt: number | null }> {
  const messages = await readUndeliveredMessageChats(now);
  // 2754 (0.1.68): a task invitation is a Sendung to these humans too, and the
  // row already counts „any Sendung in this chat".
  const tasks = readUndeliveredTaskInvitationChats(now);
  for (const id of tasks.chatIds) messages.chatIds.add(id);
  return { chatIds: messages.chatIds, nextChangeAt: earliest(messages.nextChangeAt, tasks.nextChangeAt) };
}

/** The task invitations whose order kind joins the Menschen row, and the field that names their object. */
const TASK_INVITATION_KINDS: Record<string, { object: TaskObject; key: "taskId" | "listId" }> = {
  task_invite: { object: "task", key: "taskId" },
  task_list_invite: { object: "task-list", key: "listId" },
};

/**
 * 2754 (0.1.68): the 1:1 chats with somebody my task or task-list invitation
 * did not reach. Only an ENDED order can make it so, so only those are folded.
 * Not for a chat with any message since, theirs or mine (4112): it goes first.
 * An order has no place in the history, so „since" is read off the chat
 * itself — its last message came after the order was queued.
 */
function readUndeliveredTaskInvitationChats(now: number): { chatIds: Set<string>; nextChangeAt: number | null } {
  const chatIds = new Set<string>();
  let nextChangeAt: number | null = null;
  const orders = loadOrdersOfFamily("task").filter((o) => !!TASK_INVITATION_KINDS[(o.order as { kind?: string })?.kind ?? ""]);
  const ended = orders.filter((o) => {
    if (tryingEnded(o.triesUntil, now)) return true;
    if (typeof o.triesUntil === "number") nextChangeAt = earliest(nextChangeAt, o.triesUntil);
    return false;
  });
  // 3644: invitations whose ended order already left the queue (the ledger keeps the mark).
  const left: Array<{ target: string; record: SendingRecord }> = [];
  for (const prefix of ["task-invite:", "list-invite:"]) {
    for (const record of readSendingsWithPrefix(prefix)) {
      for (const target of endedTargetsOf(record)) left.push({ target, record });
    }
  }
  if (ended.length === 0 && left.length === 0) return { chatIds, nextChangeAt };

  const index = buildDeliveryIndex();
  const samePerson = (a: string, b: string) => index.sameAccount(a, b);
  const chats = loadPersistedChats().filter((c) => !c.isGroup);
  const ledger = readSendingLedger(); // 3948: one read for the whole fold
  for (const { target, record } of left) {
    const chat = chats.find((c) => samePerson(c.id, target));
    if (!chat || chatIds.has(chat.id)) continue;
    const fold = foldSendingState({
      recipients: [target], parked: record.parked, reached: record.reached, ended: record.ended ?? {},
      orders: [], samePerson, now,
    });
    if (fold.state !== "not-delivered") continue;
    // 4112: a message after the mark was written — either direction — goes first.
    const last = loadHistory(chat.roomId).at(-1);
    const markedAt = Date.parse(record.updatedAt);
    if (last && (last.sender === "them" || (Number.isFinite(markedAt) && (last.at ?? 0) > markedAt))) continue;
    chatIds.add(chat.id);
  }
  for (const o of ended) {
    const q = o.order as Record<string, unknown>;
    const spec = TASK_INVITATION_KINDS[q.kind as string];
    const id = q[spec.key];
    if (typeof id !== "string") continue;
    const chat = chats.find((c) => samePerson(c.id, o.target));
    if (!chat || chatIds.has(chat.id)) continue;
    const record = ledger.get(taskInvitationSending(spec.object, id)) ?? null;
    const fold = foldSendingState({
      recipients: [o.target],
      parked: record?.parked ?? {},
      reached: record?.reached ?? {},
      ended: record?.ended ?? {},
      orders: orders
        .filter((x) => {
          const xq = x.order as Record<string, unknown>;
          return xq?.kind === q.kind && xq[spec.key] === id;
        })
        .map((x) => ({ target: x.target, triesUntil: x.triesUntil })),
      samePerson,
      now,
    });
    if (fold.state !== "not-delivered") continue;
    const last = loadHistory(chat.roomId).at(-1);
    const queuedAt = Date.parse(o.queuedAt);
    // 4112: any message since the order was queued — theirs or mine — goes first.
    if (last && Number.isFinite(queuedAt) && (last.at ?? chat.sortKey) > queuedAt) continue;
    chatIds.add(chat.id);
  }
  return { chatIds, nextChangeAt };
}

async function readUndeliveredMessageChats(now: number): Promise<{ chatIds: Set<string>; nextChangeAt: number | null }> {
  const chatIds = new Set<string>();
  const candidates = new Set<string>();
  let nextChangeAt: number | null = null;
  for (const o of loadOrdersOfFamily("text")) {
    if ((o.order as { groupId?: string }).groupId) continue;
    if (tryingEnded(o.triesUntil, now)) candidates.add(o.receipt);
    else if (typeof o.triesUntil === "number") nextChangeAt = earliest(nextChangeAt, o.triesUntil);
  }
  const files = await loadAllPendingFiles();
  for (const { file } of files) {
    if (file.groupId) continue;
    if (tryingEnded(file.triesUntil, now)) candidates.add(file.msgId);
    else if (typeof file.triesUntil === "number") nextChangeAt = earliest(nextChangeAt, file.triesUntil);
  }
  // 3644: sendings whose ended order already left the queue — their mark stands in the ledger.
  const leftTargets = new Map<string, string[]>();
  for (const record of readSendingsWithPrefix("chat:")) {
    const targets = endedTargetsOf(record);
    if (targets.length === 0) continue;
    const msgId = record.id.slice("chat:".length);
    candidates.add(msgId);
    leftTargets.set(msgId, targets);
  }
  if (candidates.size === 0) return { chatIds, nextChangeAt };

  const { states } = await readChatSendingStates([...candidates], now);
  const undelivered = [...states].filter(([, s]) => s === "not-delivered").map(([id]) => id);
  if (undelivered.length === 0) return { chatIds, nextChangeAt };

  const index = buildDeliveryIndex();
  const targetsOf = new Map<string, string[]>();
  for (const o of loadOrdersOfFamily("text")) {
    if (!(o.order as { groupId?: string }).groupId) targetsOf.set(o.receipt, [...(targetsOf.get(o.receipt) ?? []), o.target]);
  }
  for (const { roomId, file } of files) {
    const target = targetOfRoom(roomId);
    if (target && !file.groupId) targetsOf.set(file.msgId, [...(targetsOf.get(file.msgId) ?? []), target]);
  }
  for (const [msgId, targets] of leftTargets) targetsOf.set(msgId, [...(targetsOf.get(msgId) ?? []), ...targets]);
  const chats = loadPersistedChats().filter((c) => !c.isGroup);
  for (const msgId of undelivered) {
    const targets = targetsOf.get(msgId) ?? [];
    const chat = chats.find((c) => targets.some((t) => index.sameAccount(c.id, t)));
    if (!chat || chatIds.has(chat.id)) continue;
    const history = loadHistory(chat.roomId);
    const at = history.findIndex((m) => m.id === msgId);
    // 4112: the mark stands only while the failed message is the chat's newest.
    // Anything after it — theirs, or a later one of mine — goes first in the
    // line (0.1.68); a later failed one of mine marks the chat by itself. Not
    // in the history (deleted, chat emptied) = not the newest either: the
    // ledger keeps its mark for good, and it stood in the row for ever.
    if (at < 0 || at < history.length - 1) continue;
    chatIds.add(chat.id);
  }
  return { chatIds, nextChangeAt };
}

/**
 * The declined invitations whose answer is still on its way or did not arrive
 * — they stay visible (0.1.68): an invitation that vanished at the tap would be
 * exactly the declined one nobody ever learns about. Only once the answer is
 * delivered may it go.
 */
export function readDeclinedAnswersOnTheirWay(
  declinedEventIds: readonly string[],
  now: number = Date.now(),
): { eventIds: string[]; nextChangeAt: number | null } {
  const eventIds: string[] = [];
  let nextChangeAt: number | null = null;
  for (const eventId of declinedEventIds) {
    const read = readAnswerState(eventId, now);
    nextChangeAt = earliest(nextChangeAt, read.nextChangeAt);
    if (read.state === "in-delivery" || read.state === "not-delivered") eventIds.push(eventId);
  }
  return { eventIds: eventIds.sort(), nextChangeAt };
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

function text(v: unknown, max = 40): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

export interface WhatLookups {
  /** The moment's „TT.MM." by its id, from this device's feed. */
  momentDay(momentId: string): string | null;
  /** The pinboard entry's text whose photo an attachment carries. */
  pinboardOfAttachment(groupId: string | null, attachmentId: string): string | null;
}

/** What one waiting entry is, in the row's words (0.1.68 label list). Pure. */
export function circleSendingWhat(queue: CircleQueueName, item: object, look: WhatLookups, t: T, groupId: string | null = null): string {
  const o = item as Record<string, unknown>;
  const inner = (o.item ?? null) as Record<string, unknown> | null;
  switch (queue) {
    case "moment": {
      const moment = o.moment as Record<string, unknown> | undefined;
      const day = dayMonth(moment?.createdAt) ?? (typeof o.momentId === "string" ? look.momentDay(o.momentId) : null);
      return day ? t("kreis.sendingLineMoment", { date: day }) : t("kreis.sendingLineMomentBare");
    }
    case "pinboard": {
      const title = text(o.text) ?? text(o.link);
      return title ? t("kreis.sendingLinePinboard", { title }) : t("kreis.sendingLinePinboardBare");
    }
    case "attachment": {
      const title = typeof o.attachmentId === "string" ? look.pinboardOfAttachment(groupId, o.attachmentId) : null;
      return title ? t("kreis.sendingLinePinboard", { title }) : t("kreis.sendingLinePinboardBare");
    }
    case "bring": {
      const title = text(o.title);
      return title ? t("kreis.sendingLineBring", { title }) : t("kreis.sendingLineBringBare");
    }
    case "food": {
      const title = text(o.title);
      return title ? t("kreis.sendingLineFood", { title }) : t("kreis.sendingLineFoodBare");
    }
    case "meal": {
      const meals = Array.isArray(o.meals) ? (o.meals as Array<Record<string, unknown>>) : [];
      const title = text(meals[0]?.name);
      return title ? t("kreis.sendingLineMeal", { title }) : t("kreis.sendingLineMealBare");
    }
    case "poll": {
      const title = text(o.question);
      return title ? t("kreis.sendingLinePoll", { title }) : t("kreis.sendingLinePollBare");
    }
    case "timetable": return t("kreis.sendingLineTimetable");
    case "cost": {
      const title = text(inner?.note) ?? text(inner?.title);
      return title ? t("kreis.sendingLineCost", { title }) : t("kreis.sendingLineCostBare");
    }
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

function firstName(name: string | null | undefined): string | null {
  const s = typeof name === "string" ? name.trim() : "";
  if (!s) return null;
  return s.split(/\s+/)[0] ?? null;
}

/**
 * The lines of one group's row, oldest Sendung first. Empty when nothing of
 * mine into it ended — then the row shows no X either.
 */
export function readCircleGroupLines(groupId: string, t: T, now: number = Date.now()): CircleSendingLine[] {
  if (!groupId) return [];
  const bySending = new Map<string, CirclePendingItem[]>();
  for (const e of readCirclePendingItems()) {
    if (e.groupId !== groupId) continue;
    const list = bySending.get(e.key);
    if (list) list.push(e); else bySending.set(e.key, [e]);
  }
  if (bySending.size === 0) return [];
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => a === b || (index ??= buildDeliveryIndex()).sameAccount(a, b);
  let members: ReturnType<typeof loadGroupMembers> | null = null;
  let moments: Map<string, string | null> | null = null;
  const look: WhatLookups = {
    momentDay: (id) => {
      moments ??= new Map(loadMoments().map((m) => [m.id, dayMonth(m.createdAt)] as const));
      return moments.get(id) ?? null;
    },
    pinboardOfAttachment: (g, attachmentId) => {
      if (!g) return null;
      const entry = loadPinboardEntries(g).find((p) => p.photoId === attachmentId);
      return entry ? text(entry.text) ?? text(entry.link) : null;
    },
  };
  // An AL-ID is never a name (3336), and a device id never shows.
  const asName = (n: string | null | undefined) => (n && !/^AL-[0-9A-Z-]+$/i.test(n.trim()) ? firstName(n) : null);
  const nameOf = (device: string): string => {
    const known = asName(resolveKnownSenderName(device));
    if (known) return known;
    members ??= loadGroupMembers(groupId);
    const member = members.find((m) => m.deviceId === device || samePerson(m.deviceId, device));
    return asName(member?.displayName) ?? t("kreis.sendingNameMember");
  };
  const lines: CircleSendingLine[] = [];
  for (const [key, entries] of bySending) {
    const fold = foldSendingState({
      recipients: [], parked: {}, reached: {},
      orders: entries.map((e) => ({ target: e.target, triesUntil: e.triesUntil })),
      samePerson, now,
    });
    if (fold.state !== "not-delivered") continue;
    // Persons: groups of devices; a person counts once all of its entries ended.
    const persons: string[][] = [];
    for (const e of entries) {
      const group = persons.find((g) => g.some((d) => samePerson(d, e.target)));
      if (group) { if (!group.includes(e.target)) group.push(e.target); } else persons.push([e.target]);
    }
    const names: string[] = [];
    for (const group of persons) {
      const mine = entries.filter((e) => group.includes(e.target));
      if (mine.length === 0 || !mine.every((e) => tryingEnded(e.triesUntil, now))) continue;
      const name = nameOf(group[0]);
      if (!names.includes(name)) names.push(name);
    }
    lines.push({ id: `${groupId}|${key}`, what: circleSendingWhat(entries[0].queue, entries[0].item, look, t, groupId), names });
  }
  return lines;
}
