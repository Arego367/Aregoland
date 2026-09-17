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
import { answerSending, chatSending, invitationSending, readSending } from "@/app/lib/sending-ledger";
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
  if (invitees.length === 0) return { state: null, endedInvitees: [], nextChangeAt: null };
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
  const fold = foldSendingState({ ...base, recipients: invitees });
  const endedInvitees = fold.state === "not-delivered"
    ? invitees.filter((id) => foldSendingState({ ...base, recipients: [id] }).state === "not-delivered")
    : [];
  return { state: fold.state, endedInvitees, nextChangeAt: fold.nextChangeAt };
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
