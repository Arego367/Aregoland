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
import { loadAllPendingFiles, resendPendingFile } from "@/app/lib/chats";
import { reopenEndedCircleEntries } from "@/app/lib/circle-receipt-queues";
import { circleSending, type CircleObject } from "@/app/lib/sending-ledger";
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
  const list = [...rooms];
  if (list.length > 0 && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent<SendingResendDetail>(SENDING_RESEND_EVENT, { detail: { rooms: list } }));
    } catch { /* no window — the next regular flush takes it along */ }
  }
  return list;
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
  const list = [...rooms];
  if (list.length > 0 && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent<SendingResendDetail>(SENDING_RESEND_EVENT, { detail: { rooms: list } }));
    } catch { /* no window — the next regular flush takes it along */ }
  }
  return list;
}
