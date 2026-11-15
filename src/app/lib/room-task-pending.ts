/**
 * Räume-Aufgaben — Outbox + Apply-Helper für Foundation-Sync (1158a).
 *
 * Pattern wie `task-invitations.ts`: pro Peer-Room (1:1-Fan-Out) eine
 * Pending-Queue, damit Pakete bei offline-Peer aufgehoben und beim Reconnect
 * nachgereicht werden. Verteilungs-Logik im App-Layer: jeder Sender feuert
 * pro Raum-Mitglied (außer sich selbst) `roomId = deriveRoomId(my, peer)`
 * und ein `room_task_upsert` / `room_task_remove` / `room_task_comment`-Paket.
 *
 * Die Apply-Funktionen delegieren an `room-tasks.ts` — diese Schicht ist nur
 * das App-Glue zwischen P2P-Manager und Storage.
 */

import type {
  RoomTaskUpsertMessage,
  RoomTaskRemoveMessage,
  RoomTaskCommentMessage,
} from '@/app/lib/p2p-manager';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { localKeyFamily } from "@/app/lib/local-store";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, flushReceiptQueue, receiptQueue, stampReceipt, type ReceiptQueueOps, type WithReceipt,
} from "@/app/lib/circle-receipts";
import { circleQueueRooms, loadCircleQueue, mayDeliverCircleItem, moveLegacyCircleQueue, writeCircleQueue } from "@/app/lib/circle-pot";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";
import type { SendRoom } from "@/app/lib/send-room";
import { houseRoles, houseRolesAct, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4013e (N2, 3642s): the queue's records and the receivers' two questions run
// in the core (`core/src/cards/house/room_pending.rs`, part `roles`); here stay
// which lines hold a queue, the flush with its sends, and my device in a house
// (`hausIdentity`), which the core asks.
const RULES: HouseSyncRules = {
  hausDevice: (spaceId: string) => hausIdentity(spaceId)?.deviceId ?? null,
};

function wire(args: Record<string, unknown>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)]));
}

// ── Pending-Outbox pro Room ─────────────────────────────────────────────────
//
// 4350b: the queue lies in the travelling pot (family `house`, queue
// `room-task`, `circle-pot.ts`): every own device may deliver an entry, it goes
// to the recipient's Nest without a line, and towards a device that
// acknowledges room tasks (`roomTaskAckCapable`) only its receipt (`_ob` →
// `pkt_ack`) clears it; towards an older one the send success, as before. The
// rules (one entry per kind and key, a removal takes the task's queued changes
// along, clearing only the message that went out) stay the core's
// (`room_pending.rs`): the web hands it the line's list and lays the list it
// answers. Rows `room-task` (task, comment) and `room-task-revoke` (removal).

const PENDING_PREFIX = 'aregoland_room_tasks_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "4350b: alte Warteschlange je Leitung für Raum-Aufgaben-Pakete — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});

export interface PendingRoomTaskUpsert {
  kind: 'room_task_upsert';
  spaceId: string;
  taskId: string;
  msg: RoomTaskUpsertMessage;
}

export interface PendingRoomTaskRemove {
  kind: 'room_task_remove';
  spaceId: string;
  taskId: string;
  msg: RoomTaskRemoveMessage;
}

export interface PendingRoomTaskComment {
  kind: 'room_task_comment';
  spaceId: string;
  taskId: string;
  commentId: string;
  msg: RoomTaskCommentMessage;
}

export type PendingRoomTaskItem =
  | PendingRoomTaskUpsert
  | PendingRoomTaskRemove
  | PendingRoomTaskComment;

/** The row an entry goes under: its removal wakes silently. */
export function roomTaskRow(item: unknown): "room-task" | "room-task-revoke" {
  return (item as { kind?: unknown } | null)?.kind === 'room_task_remove' ? "room-task-revoke" : "room-task";
}

/** One line's list as the pot holds it — the core picks the entries that count. */
function lineQueue(roomId: string): unknown[] {
  return loadCircleQueue<unknown>(roomId, "room-task");
}

/** Lay one line's whole list (the vectors' writer, and the receipt run's). `false`: nothing stored. */
export function writeRoomTaskPending(roomId: string, items: unknown[]): boolean {
  return writeLine(roomId, items);
}

function writeLine(roomId: string, items: unknown[]): boolean {
  const stored = writeCircleQueue(roomId, "room-task", roomTaskRow, items);
  announceCirclePending();
  return stored;
}

/** The entries of one pair room, oldest first, with their marks. */
export function loadRoomTaskPending(roomId: string): WithReceipt<PendingRoomTaskItem>[] {
  return houseRoles<WithReceipt<PendingRoomTaskItem>[]>('roomTasksAsLoaded', wire({ queue: lineQueue(roomId) }));
}

/** The dedupe/remove key of a queued item — what `removeRoomTaskPending` expects. */
export function roomTaskPendingKey(item: PendingRoomTaskItem): string {
  return houseRoles<string>('roomTaskPendingKey', wire({ item }));
}

/**
 * Queue an item for this pair room. `ack`: the receipt id the door minted for
 * this target. `false` = it lies nowhere, i.e. it is NOT queued (P16). A new
 * item replaces one of its kind and key; a removal takes the task's queued
 * upserts and comments along.
 */
export function addRoomTaskPending(roomId: string, item: PendingRoomTaskItem, ack: AckId = null): boolean {
  const stamped = stampReceipt(item, roomTaskRow(item), ack);
  return writeLine(roomId, houseRoles<unknown[]>('roomTasksParked', wire({ queue: lineQueue(roomId), item: stamped })));
}

/**
 * Take an item off the queue. With `msg`, only if the queued item carries
 * exactly that message: a newer upsert of the same task, queued while the
 * older one was on its way, must stay.
 */
export function removeRoomTaskPending(
  roomId: string,
  kind: PendingRoomTaskItem['kind'],
  key: string,
  msg?: PendingRoomTaskItem['msg'],
): void {
  const queue = lineQueue(roomId);
  const kept = houseRoles<unknown[]>('roomTasksWithout', wire({ queue, kind, key, msg }));
  if (kept.length !== queue.length) writeLine(roomId, kept);
}

/** Every pair room — of THIS device — with a waiting room task. */
export function listRoomTaskPendingRooms(): string[] {
  return circleQueueRooms("room-task");
}

// Built on first use: the receipt rules ask the door's tables, and this module
// is loaded inside the door's import cycle.
let ops: ReceiptQueueOps<PendingRoomTaskItem> | null = null;
const realOps = () => (ops ??= receiptQueue<PendingRoomTaskItem>("room-task", {
  load: loadRoomTaskPending,
  write: writeLine,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "room-task"),
}));
export const roomTaskReceipts: ReceiptQueueOps<PendingRoomTaskItem> = {
  kind: "room-task",
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "room-task"),
  removeByAckIds: (roomId, ackIds) => realOps().removeByAckIds(roomId, ackIds),
  bumpAttempts: (roomId, ackId) => realOps().bumpAttempts(roomId, ackId),
  endTrying: (roomId, ackId, until) => realOps().endTrying(roomId, ackId, until),
  ensureDeadlines: (roomId, now) => realOps().ensureDeadlines(roomId, now),
  ensureReceiptIds: (roomId) => realOps().ensureReceiptIds(roomId),
  load: (roomId) => realOps().load(roomId),
  askIds: (roomId) => realOps().askIds(roomId),
  reopenEnded: (roomId, pick, now) => realOps().reopenEnded(roomId, pick, now),
  reopenPicked: (roomId, pick, rules, now) => realOps().reopenPicked(roomId, pick, rules, now),
  scan: (items, rules) => realOps().scan(items, rules),
  sweep: (roomId, target, rules, now) => realOps().sweep(roomId, target, rules, now),
  sendingsAnsweredBy: (roomId, ackIds) => realOps().sendingsAnsweredBy(roomId, ackIds),
};

/** A receipt came back on this line — clear whichever room task waited for it. */
export function removeRoomTasksByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  return roomTaskReceipts.removeByAckIds(roomId, ackIds);
}

registerAskSource("room-tasks", (roomId) =>
  targetOfRoom(roomId) ? roomTaskReceipts.askIds(roomId).map((id) => ({ kind: roomTaskRow(null), id })) : [],
);

/** Once, at start: the old device-local queue into the pot. Returns how many moved. */
export function migrateLegacyRoomTaskPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "room-task", roomTaskRow);
}

/** The sending side of the P2P manager this queue needs. */
export interface RoomTaskSender {
  sendRoomTaskUpsert(room: SendRoom, msg: RoomTaskUpsertMessage & { _ob?: string }): Promise<boolean>;
  sendRoomTaskRemove(room: SendRoom, msg: RoomTaskRemoveMessage & { _ob?: string }): Promise<boolean>;
  sendRoomTaskComment(room: SendRoom, msg: RoomTaskCommentMessage & { _ob?: string }): Promise<boolean>;
  /** Does the device on this line acknowledge room tasks (`roomTaskAckCapable`)? */
  peerSupportsRoomTaskAck(roomId: string): boolean;
}

/** One entry on the wire — through the send way of its kind, with its receipt id. */
export function sendRoomTaskItem(manager: RoomTaskSender, room: SendRoom, item: PendingRoomTaskItem, ob: string | null): Promise<boolean> {
  const o = ob ? { _ob: ob } : {};
  if (item.kind === 'room_task_upsert') return manager.sendRoomTaskUpsert(room, { ...item.msg, ...o });
  if (item.kind === 'room_task_remove') return manager.sendRoomTaskRemove(room, { ...item.msg, ...o });
  return manager.sendRoomTaskComment(room, { ...item.msg, ...o });
}

const flushing = new Map<string, Promise<void>>();

/**
 * Re-send the queue of one pair room, in order, through the common queue run
 * (`flushReceiptQueue`). ONE flush per room at a time: the mount drain and the
 * 'connected' flush both call this, and before they ran side by side and sent
 * every queued item twice. A second call while one runs gets the running one.
 */
export function flushRoomTaskPendingQueue(manager: RoomTaskSender, roomId: string): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    if (!lineQueue(roomId).length) return;
    roomTaskReceipts.ensureDeadlines(roomId);
    await flushReceiptQueue({
      roomId,
      ops: roomTaskReceipts,
      peerAcknowledges: manager.peerSupportsRoomTaskAck(roomId),
      items: loadRoomTaskPending(roomId),
      send: (item, ob, marks) => resendFromQueue(
        { kind: roomTaskRow(item), roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
        (room) => sendRoomTaskItem(manager, room, item, ob),
      ),
      clearOnSendOk: (item) => removeRoomTaskPending(roomId, item.kind, roomTaskPendingKey(item), item.msg),
    });
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
}

// ── Apply-Helper (Empfänger-Seite) ──────────────────────────────────────────

/*
 * Empfangs-Härtung — ZWEI Fragen, nicht eine (im Kern, `room_pending.rs`):
 * bin ICH Mitglied des angegebenen Raums (205b/Befund 3), und ist der ABSENDER
 * noch Mitglied (1262)? Der Absender steht nicht im Paket — er kommt aus der
 * Pair-Room-ID, über die das Paket kam; fehlt er, wird nicht angenommen (S10).
 * Danach entscheiden die Empfangs-Regeln der Raum-Aufgaben (`room-tasks.ts`),
 * was dieses Mitglied ändern darf. Die drei Empfänger sagen, ob dieses Gerät
 * die Änderung übernommen hat; der Aufrufer feuert sein Ereignis nur dann.
 */

export function handleRoomTaskUpsert(
  msg: RoomTaskUpsertMessage,
  senderDeviceId: string | null | undefined,
): boolean {
  // 4894: my device in the house — a task shut to me („Für alle im Haus
  // sichtbar" off, not mine) leaves this device instead of being kept.
  const me = typeof msg?.spaceId === 'string' ? hausIdentity(msg.spaceId)?.deviceId ?? null : null;
  return houseRolesAct<boolean>('handleRoomTaskUpsert', wire({ msg, sender: senderDeviceId, me }), RULES);
}

export function handleRoomTaskRemove(
  msg: RoomTaskRemoveMessage,
  senderDeviceId: string | null | undefined,
): boolean {
  return houseRolesAct<boolean>('handleRoomTaskRemove', wire({ msg, sender: senderDeviceId }), RULES);
}

export function handleRoomTaskComment(
  msg: RoomTaskCommentMessage,
  senderDeviceId: string | null | undefined,
): boolean {
  return houseRolesAct<boolean>('handleRoomTaskComment', wire({ msg, sender: senderDeviceId }), RULES);
}
