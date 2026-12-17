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
import { type StoredMessage, loadAllPendingFiles, loadHistory, loadPersistedChats, pendingFileHasBytes, resendPendingFile, savePendingFile, savePendingMessage } from "@/app/lib/chats";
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
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { recordDevices, reparkShape } from "@/app/lib/sending-rules";

/** Asks the resend flush to run for these pair rooms (`use-p2p-handlers.ts`). */
export const SENDING_RESEND_EVENT = "aregoland-sending-resend";

export interface SendingResendDetail {
  rooms: string[];
}

/*
 * 4454aa: which waiting things a tap reaches is the core's (card 0 part
 * `delivery`, `transport::delivery::send_again`): the chat sending's own
 * orders and files (none into a group I left), whether a left text is parked
 * anew, which circle entries a tap picks, which task orders still fit the
 * members and who gets the task anew. Here the stores are read, the groups I
 * left asked (card 11) and the reaching done: a new deadline, the parked text,
 * the flush, the invitation.
 */
const textOf = (v: unknown): string | null => (typeof v === "string" ? v : null);
const groupsLeft = (groups: Iterable<string | null | undefined>): string[] =>
  [...new Set([...groups].filter((g): g is string => !!g))].filter((g) => groupMembershipEnded(g));

/**
 * Send one chat sending again — text or file, 1:1 or circle. Returns the pair
 * rooms that got something to send; empty means there was nothing ended.
 */
export async function resendChatSending(msgId: string, now: number = Date.now()): Promise<string[]> {
  const orders = loadOrdersOfFamily("text");
  const files = await loadAllPendingFiles();
  const ended = groupsLeft([...orders.map((o) => textOf((o.order as { groupId?: unknown } | undefined)?.groupId)), ...files.map(({ file }) => file.groupId)]);
  const pick = deliveryAsk<{ orders: number[]; files: number[] }>({
    q: "sa", part: "chat", msg: msgId ?? "",
    orders: orders.map((o) => ({ msg: o.receipt, group: textOf((o.order as { groupId?: unknown } | undefined)?.groupId) })),
    files: files.map(({ file }) => ({ msg: file.msgId, group: textOf(file.groupId) })),
    ended,
  });
  const rooms = new Set<string>();
  for (const i of pick.orders) {
    const order = orders[i];
    if (!resendOrder(order.target, order.receipt, now)) continue;
    const room = roomOfTarget(order.target);
    if (room) rooms.add(room);
  }
  for (const i of pick.files) {
    const { roomId } = files[i];
    if (await resendPendingFile(roomId, msgId, now)) rooms.add(roomId);
  }
  if (msgId) for (const room of await reparkLeftSending(msgId)) rooms.add(room);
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
 * targets. The quote of a reply does not go along again.
 *
 * 5743: a file's ended order leaves the same way — its bytes do not leave with
 * it, they stay in the media store under the message's `mediaId`. So a file of
 * mine is parked anew from there (the same `msgId`, a fresh order and
 * deadline), as long as its bytes are still on THIS device; where they are
 * gone nothing is parked and the menu names that instead (`bytesGone`,
 * `sending-read.ts`).
 */
async function reparkLeftSending(msgId: string): Promise<string[]> {
  const record = readSending(chatSending(msgId));
  // `file` goes along only when true — a text never depends on it.
  let found: { mine: boolean; plainText: boolean; file?: true; group: string | null } | null = null;
  let message: StoredMessage | null = null;
  let groupId: string | undefined;
  if (record) {
    for (const chat of loadPersistedChats()) {
      const m = loadHistory(chat.roomId).find((x) => x.id === msgId);
      if (!m) continue;
      const shape = reparkShape(m); // 5987h: mine, plain text, bytes wanted — the core's
      const plainText = shape.plainText;
      const file = shape.wantsBytes
        && await pendingFileHasBytes({ mediaId: m.mediaId, fileData: m.fileData, parkedHere: true });
      found = { mine: shape.mine, plainText, ...(file ? { file: true as const } : {}), group: chat.isGroup ? chat.id : null };
      message = m;
      groupId = chat.isGroup ? chat.id : undefined;
      break;
    }
  }
  const targets = deliveryAsk<string[]>({
    q: "sa", part: "leftText", record: record ? JSON.stringify(record) : null, found, ended: groupsLeft([found?.group]),
  });
  if (targets.length === 0 || !message || !found) return [];
  const rooms: string[] = [];
  for (const target of targets) {
    const room = roomOfTarget(target);
    if (!room) continue;
    const ok = found.plainText
      ? savePendingMessage(room, msgId, message.text, groupId, undefined, message.at)
      : await savePendingFile(room, {
          msgId,
          ...(message.mediaId ? { mediaId: message.mediaId } : { fileData: dataUrlBytes(message.fileData) }),
          fileName: message.fileName || "file",
          fileMime: message.fileMime || "application/octet-stream",
          ...(groupId ? { groupId } : {}),
          ...(typeof message.at === "number" ? { sentAt: message.at } : {}),
        });
    if (ok) rooms.push(room);
  }
  return rooms;
}

/** Bare base64 bytes of an inline medium (`savePendingFile` takes them without the `data:` prefix). */
function dataUrlBytes(v: string | undefined): string | undefined {
  if (typeof v !== "string") return undefined;
  const comma = v.startsWith("data:") ? v.indexOf(",") : -1;
  return comma >= 0 ? v.slice(comma + 1) : v;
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
type CircleTapPick = { how: "group" | "giveUpGroup" | "giveUpInvite"; group: string } | { how: "object"; object: string; id: string };

/** Does this tap reach anything, and which entries does it pick (the core asks per entry)? */
function circleTap(pick: CircleTapPick): ((groupId: string | null, key: string, item?: object) => boolean) | null {
  const ended = (groups: Array<string | null>) => groupsLeft(groups);
  const g0 = "group" in pick ? pick.group : null;
  if (!deliveryAsk<boolean>({ q: "sa", part: "circleOpen", pick, ended: ended([g0]) })) return null;
  return (groupId, key, item) => {
    const evt = (item as { evt?: { action?: unknown; groupId?: unknown } } | undefined)?.evt;
    return deliveryAsk<boolean>({
      q: "sa", part: "circlePick", pick,
      entry: { group: groupId, key, evtAction: textOf(evt?.action), evtGroup: textOf(evt?.groupId) },
      ended: ended([groupId]),
    });
  };
}

export function resendCircleGroup(groupId: string, now: number = Date.now()): string[] {
  // 2786e: taken out of the group (0.1.78) — nothing of mine goes into it again (the core's).
  const pick = circleTap({ how: "group", group: groupId ?? "" });
  if (!pick) return [];
  const rooms = reopenEndedCircleEntries(pick, now);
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
  const pick = circleTap({ how: "giveUpGroup", group: groupId ?? "" });
  if (!pick) return 0;
  const { dropped, sendings } = dropEndedCircleEntries(pick, now);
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
  const pick = circleTap({ how: "giveUpInvite", group: groupId ?? "" });
  if (!pick) return 0;
  const { dropped } = dropEndedCircleEntries(pick, now);
  return dropped;
}

/** 2754 (0.1.68): „Erneut senden" at a moment or an area object — exactly its own ended entries. */
export function resendCircleObject(object: CircleObject, id: string, now: number = Date.now()): string[] {
  const pick = circleTap({ how: "object", object, id: id ?? "" });
  if (!pick) return [];
  const rooms = reopenEndedCircleEntries(pick, now);
  askForFlush(rooms);
  return rooms;
}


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
  const orders = loadOrdersOfFamily("task");
  const devices = [...new Set([...members, ...orders.map((o) => o.target)].filter(Boolean))];
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => (index ??= buildDeliveryIndex()).sameAccount(a, b);
  const same: string[][] = [];
  if (devices.length > 1) for (const a of devices) for (const b of devices) if (a !== b && samePerson(a, b)) same.push([a, b]);
  const picked = deliveryAsk<number[]>({
    q: "sa", part: "task", object, id: id ?? "", members: [...members], same,
    orders: orders.map((o) => {
      const q = (o.order ?? {}) as Record<string, unknown>;
      return { target: o.target, kind: textOf(q.kind), taskId: textOf(q.taskId), listId: textOf(q.listId) };
    }),
  });
  const rooms = new Set<string>();
  for (const i of picked) {
    const order = orders[i];
    if (!resendOrder(order.target, order.receipt, now)) continue;
    const room = roomOfTarget(order.target);
    if (room) rooms.add(room);
  }
  if (!id) return [];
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
  const devices = [...new Set([...members, ...recordDevices(records, false)].filter(Boolean))];
  const same: string[][] = [];
  for (const a of devices) for (const b of devices) if (a !== b && samePerson(a, b)) same.push([a, b]);
  const targets = deliveryAsk<string[]>({ q: "sa", part: "taskLeft", records: records.map((r) => (r ? JSON.stringify(r) : null)), members: [...members], same });
  if (targets.length === 0 || typeof window === "undefined") return [];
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
