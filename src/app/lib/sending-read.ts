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
  answerSending, chatSending, firstInvitationSending, firstTaskInvitationSending, invitationSending, listItemStatusPrefix,
  readSending, readSendingsWithPrefix, taskInvitationSending, taskStatusSending, withdrawalSending,
  type SendingRecord, type TaskObject, type WithdrawalObject,
} from "@/app/lib/sending-ledger";
import { loadOrdersOfFamily, targetOfRoom } from "@/app/lib/delivery-queue";
import { loadAllPendingFiles, loadHistory, loadPersistedChats, pendingFileHasBytes, type PendingFile } from "@/app/lib/chats";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { tryingEnded } from "@/app/lib/delivery-pipeline";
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
  for (const o of loadOrdersOfFamily("text")) {
    if (wanted.has(o.receipt)) add(o.receipt, { target: o.target, triesUntil: o.triesUntil });
  }
  const files = new Map<string, PendingFile[]>();
  for (const { roomId, file } of await loadAllPendingFiles()) {
    if (!wanted.has(file.msgId)) continue;
    const target = targetOfRoom(roomId);
    if (!target) continue;
    add(file.msgId, { target, triesUntil: file.triesUntil });
    const list = files.get(file.msgId);
    if (list) list.push(file); else files.set(file.msgId, [file]);
  }

  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => (index ??= buildDeliveryIndex()).sameAccount(a, b);

  for (const msgId of wanted) {
    const record = readSending(chatSending(msgId));
    const mine = orders.get(msgId) ?? [];
    if (!record && mine.length === 0) continue;
    const fold = foldSendingState({
      recipients: Object.keys(record?.parked ?? {}),
      parked: record?.parked ?? {},
      reached: record?.reached ?? {},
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
    const ended = (files.get(msgId) ?? []).filter((f) => tryingEnded(f.triesUntil, now));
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
    foldSendingState({ recipients, parked: record?.parked ?? {}, reached: record?.reached ?? {}, orders, samePerson, now });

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
    hasEnded: state === "not-delivered" && mine.some((o) => tryingEnded(o.triesUntil, now)),
    nextChangeAt,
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
    orders,
    samePerson: (a, b) => index.sameAccount(a, b),
    now,
  });
  return fold;
}

/**
 * The 1:1 chats in which a sending of mine is not delivered — the people list
 * shows „Nicht zugestellt" there (0.1.68). Not for a chat in which the other
 * person has written since: their message goes first in the line.
 *
 * Only an ENDED order can make a sending not delivered, so only chats with an
 * ended order are folded at all — the list stays cheap for everybody else.
 */
export async function readUndeliveredChats(now: number = Date.now()): Promise<{ chatIds: Set<string>; nextChangeAt: number | null }> {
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
  const chats = loadPersistedChats().filter((c) => !c.isGroup);
  for (const msgId of undelivered) {
    const targets = targetsOf.get(msgId) ?? [];
    const chat = chats.find((c) => targets.some((t) => index.sameAccount(c.id, t)));
    if (!chat || chatIds.has(chat.id)) continue;
    const history = loadHistory(chat.roomId);
    const at = history.findIndex((m) => m.id === msgId);
    // Written since by the other one? Their message goes first (0.1.68). The
    // history is in arrival order, so „since" is „after it in the list".
    if (at >= 0 && history.slice(at + 1).some((m) => m.sender === "them")) continue;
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
