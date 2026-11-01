/**
 * „Erneut senden" for a chat sending (Card 0.89, surface 0.1.68).
 *
 * WHAT IT IS: a new deadline for every order of this sending whose trying has
 * ENDED — nothing else (**S2**: a new send starts a new deadline). An order that
 * still tries is left alone, and a target that already acknowledged has no
 * order left to touch, so nobody gets the thing twice on purpose; a duplicate
 * that happens anyway dies at the recipient's de-duplication over the `msgId`.
 *
 * WHAT IT IS NOT: a second send path. The bytes go out through the queue's own
 * resend (the flush), through the resend door and with its ticket (0.68) —
 * this module only reopens the orders and asks for the flush.
 */

import { loadOrdersOfFamily, resendOrder, roomOfTarget } from "@/app/lib/delivery-queue";
import { loadAllPendingFiles, loadHistory, loadPersistedChats, resendPendingFile, savePendingMessage } from "@/app/lib/chats";
import { dropEndedCircleEntries, reopenEndedCircleEntries } from "@/app/lib/circle-receipt-queues";
import {
  chatSending, circleSending, dropSendingRecords, endedTargetsOf, listItemStatusPrefix, readSending, readSendingsWithPrefix,
  taskInvitationSending, taskStatusSending, type CircleObject,
} from "@/app/lib/sending-ledger";
import { loadIdentity } from "@/app/auth/identity";
import { loadTaskLists, loadTasks } from "@/app/lib/tasks";
import { itemSpeakerOf } from "@/app/lib/identities/item-identity";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import type { TaskInviteMessage, TaskListInviteMessage } from "@/app/lib/p2p-manager";
import { taskOrderFitsMembers } from "@/app/lib/sending-read";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";

/** Asks the resend flush to run for these pair rooms (`use-p2p-handlers.ts`). */
export const SENDING_RESEND_EVENT = "aregoland-sending-resend";

export interface SendingResendDetail {
  rooms: string[];
}

/**
 * Send one chat sending again — text or file, 1:1 or circle. Returns the pair
 * rooms that got something to send; empty means there was nothing ended.
 */
export async function resendChatSending(msgId: string, now: number = Date.now()): Promise<string[]> {
  if (!msgId) return [];
  const rooms = new Set<string>();
  for (const order of loadOrdersOfFamily("text")) {
    if (order.receipt !== msgId) continue;
    // 2786e: a circle text into a group I was taken out of stays „nicht zugestellt".
    const groupId = (order.order as { groupId?: unknown } | undefined)?.groupId;
    if (typeof groupId === "string" && groupId && groupMembershipEnded(groupId)) continue;
    if (!resendOrder(order.target, order.receipt, now)) continue;
    const room = roomOfTarget(order.target);
    if (room) rooms.add(room);
  }
  for (const { roomId, file } of await loadAllPendingFiles()) {
    if (file.msgId !== msgId) continue;
    if (file.groupId && groupMembershipEnded(file.groupId)) continue;
    if (await resendPendingFile(roomId, msgId, now)) rooms.add(roomId);
  }
  for (const room of reparkLeftText(msgId)) rooms.add(room);
  const list = [...rooms];
  if (list.length > 0 && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent<SendingResendDetail>(SENDING_RESEND_EVENT, { detail: { rooms: list } }));
    } catch { /* no window — the next regular flush takes it along */ }
  }
  return list;
}

/**
 * 3644 (ceo 3644t): the text orders of this sending that ENDED and already left
 * the queue (7 days after the end; the mark stands in the ledger) — „Erneut
 * senden“ parks the text anew from the message itself, to exactly those
 * targets. Only a text: a file's bytes left with its order, and its menu names
 * that instead (`bytesGone`). The quote of a reply does not go along again.
 */
function reparkLeftText(msgId: string): string[] {
  const targets = endedTargetsOf(readSending(chatSending(msgId)));
  if (targets.length === 0) return [];
  let found: { text: string; at?: number; groupId?: string } | null = null;
  for (const chat of loadPersistedChats()) {
    const m = loadHistory(chat.roomId).find((x) => x.id === msgId);
    if (!m) continue;
    if (m.sender !== "me" || m.type !== "text" || m.mediaId || m.fileData) return [];
    found = { text: m.text, at: m.at, groupId: chat.isGroup ? chat.id : undefined };
    break;
  }
  if (!found) return [];
  if (found.groupId && groupMembershipEnded(found.groupId)) return [];
  const rooms: string[] = [];
  for (const target of targets) {
    const room = roomOfTarget(target);
    if (room && savePendingMessage(room, msgId, found.text, found.groupId, undefined, found.at)) rooms.push(room);
  }
  return rooms;
}

function askForFlush(rooms: string[]): void {
  if (rooms.length === 0 || typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent<SendingResendDetail>(SENDING_RESEND_EVENT, { detail: { rooms } }));
  } catch { /* no window — the next regular flush takes it along */ }
}

/**
 * 2754 (0.1.68): „Erneut senden" at the row above the group list — a fresh
 * deadline for every Sendung of mine into this group whose trying ENDED: the
 * timeline, the areas, the moments. What still tries or already arrived is
 * left alone. Returns the pair rooms that got something.
 */
export function resendCircleGroup(groupId: string, now: number = Date.now()): string[] {
  // 2786e: taken out of the group (0.1.78) — nothing of mine goes into it again.
  if (!groupId || groupMembershipEnded(groupId)) return [];
  const rooms = reopenEndedCircleEntries((g) => g === groupId, now);
  askForFlush(rooms);
  return rooms;
}

/**
 * 4219 (0.1.68 „Nicht mehr senden — giving a stuck Sendung up"): the way out
 * beside „Erneut senden" at the X of the row above the group list. Every
 * Sendung of mine into this group whose trying ENDED stops waiting: its queue
 * entries go, and so do the ledger records no entry waits under any more.
 * What still tries is left alone, and nothing local is deleted — the moment,
 * the entry, the list stay on this device. Returns how many entries went.
 */
export function giveUpCircleGroup(groupId: string, now: number = Date.now()): number {
  if (!groupId) return 0;
  const { dropped, sendings } = dropEndedCircleEntries((g) => g === groupId, now);
  dropSendingRecords(sendings);
  return dropped;
}

/**
 * 4219: „Nicht mehr senden" at the invitation row in the state `stopped` —
 * only the invitation into this group (`group_announce`) towards those it did
 * not reach and whose trying ended. Afterwards the invitation reads as through
 * (`groupInviteStatus`), and the row goes.
 */
export function giveUpGroupInvite(groupId: string, now: number = Date.now()): number {
  if (!groupId) return 0;
  const { dropped } = dropEndedCircleEntries((g, _key, item) => {
    const evt = (item as { evt?: { groupId?: unknown; action?: unknown } }).evt;
    return evt?.action === "group_announce" && evt.groupId === groupId && (g === groupId || g === null);
  }, now);
  return dropped;
}

/** 2754 (0.1.68): „Erneut senden" at a moment or an area object — exactly its own ended entries. */
export function resendCircleObject(object: CircleObject, id: string, now: number = Date.now()): string[] {
  if (!id) return [];
  const sending = circleSending(object, id);
  const rooms = reopenEndedCircleEntries((g, key) => key === sending && !(g && groupMembershipEnded(g)), now);
  askForFlush(rooms);
  return rooms;
}

/** The order kinds a task's or a list's line folds (2755) — what its „Erneut senden" reopens. */
const TASK_LINE_KINDS = {
  task: { key: "taskId", kinds: ["task_invite", "task_status_update", "task_invite_revoke"] },
  "task-list": { key: "listId", kinds: ["task_list_invite", "task_list_item_status", "task_list_invite_revoke"] },
} as const;

/**
 * 2755 (0.1.68): „Erneut senden" at the line above a task's or a list's member
 * picker. The same cut as at the chat: a new deadline for every order of this
 * object's Sendungen whose trying ENDED, then the flush — the invitation, a
 * state or an un-invitation goes out again exactly as it was parked, to exactly
 * the members it did not reach. Returns the pair rooms that got something.
 *
 * 2786e: `members` is the object's member list NOW — an order whose target
 * left or came back since is not reopened (`taskOrderFitsMembers`).
 */
export function resendTaskSendings(
  object: "task" | "task-list", id: string, members: readonly string[], now: number = Date.now(),
): string[] {
  if (!id) return [];
  const spec = TASK_LINE_KINDS[object];
  const rooms = new Set<string>();
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => (index ??= buildDeliveryIndex()).sameAccount(a, b);
  for (const order of loadOrdersOfFamily("task")) {
    const q = order.order as Record<string, unknown>;
    if (q?.[spec.key] !== id || !(spec.kinds as readonly unknown[]).includes(q.kind)) continue;
    if (!taskOrderFitsMembers(object, q.kind, order.target, members, samePerson)) continue;
    if (!resendOrder(order.target, order.receipt, now)) continue;
    const room = roomOfTarget(order.target);
    if (room) rooms.add(room);
  }
  for (const room of resendLeftTaskInvitation(object, id, members, samePerson)) rooms.add(room);
  const list = [...rooms];
  if (list.length > 0 && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent<SendingResendDetail>(SENDING_RESEND_EVENT, { detail: { rooms: list } }));
    } catch { /* no window — the next regular flush takes it along */ }
  }
  return list;
}

/**
 * 3644 (ceo 3644t): members whose invitation or state of this task or list
 * ENDED and already left the queue (the mark stands in the ledger) get the
 * object as it stands NOW — a new invitation, which carries the current states
 * too. The parked packet itself left with its order. Only current members; an
 * un-invitation goes again from its own row (the withdrawal echo).
 */
function resendLeftTaskInvitation(
  object: "task" | "task-list", id: string, members: readonly string[], samePerson: (a: string, b: string) => boolean,
): string[] {
  const records = [
    readSending(taskInvitationSending(object, id)),
    ...(object === "task" ? [readSending(taskStatusSending(id))] : readSendingsWithPrefix(listItemStatusPrefix(id))),
  ];
  const targets = new Set<string>();
  for (const r of records) {
    for (const t of endedTargetsOf(r)) if (members.some((m) => m === t || samePerson(m, t))) targets.add(t);
  }
  if (targets.size === 0 || typeof window === "undefined") return [];
  const page = loadIdentity()?.deviceId;
  if (!page) return [];
  const recipientDeviceIds = [...targets];
  try {
    if (object === "task") {
      const task = loadTasks().find((t) => t.id === id);
      if (!task) return [];
      const me = itemSpeakerOf(task, page);
      if (!me) return [];
      const msg: TaskInviteMessage = {
        _t: "task_invite", taskId: task.id, senderDeviceId: me, senderName: ownShareableNameAs(me),
        task, members: task.invitedMembers ?? [],
      };
      window.dispatchEvent(new CustomEvent("aregoland-send-task-invite", { detail: { msg, recipientDeviceIds } }));
    } else {
      const list = loadTaskLists().find((l) => l.id === id);
      if (!list) return [];
      const me = itemSpeakerOf(list, page);
      if (!me) return [];
      const msg: TaskListInviteMessage = {
        _t: "task_list_invite", listId: list.id, senderDeviceId: me, senderName: ownShareableNameAs(me), list,
      };
      window.dispatchEvent(new CustomEvent("aregoland-send-task-list-invite", { detail: { msg, recipientDeviceIds } }));
    }
  } catch { return []; }
  return recipientDeviceIds.map((t) => roomOfTarget(t)).filter((r): r is string => !!r);
}
