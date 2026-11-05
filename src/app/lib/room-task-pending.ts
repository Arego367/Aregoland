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
import { localKeyFamily, listLocalKeys } from "@/app/lib/local-store";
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

const PENDING_PREFIX = 'aregoland_room_tasks_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Raum-Aufgaben-Pakete an Mitglieder.",
});
// The core names the key itself (`room_pending.rs`); declared here for the door list.
void pendingKey;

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

/** Read through the local-store door, so a queue the storage refused (and the shelf caught) is seen (P16). */
export function loadRoomTaskPending(roomId: string): PendingRoomTaskItem[] {
  return houseRoles<PendingRoomTaskItem[]>('loadRoomTaskPending', wire({ roomId }));
}

/** The dedupe/remove key of a queued item — what `removeRoomTaskPending` expects. */
export function roomTaskPendingKey(item: PendingRoomTaskItem): string {
  return houseRoles<string>('roomTaskPendingKey', wire({ item }));
}

/**
 * Queue an item for this pair room. `false` = it lies nowhere (neither stored
 * nor on the catch-up shelf), i.e. it is NOT queued (P16). A new item replaces
 * one of its kind and key; a removal takes the task's queued upserts and
 * comments along.
 */
export function addRoomTaskPending(roomId: string, item: PendingRoomTaskItem): boolean {
  return houseRolesAct<boolean>('addRoomTaskPending', wire({ roomId, item }));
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
  houseRolesAct<void>('removeRoomTaskPending', wire({ roomId, kind, key, msg }));
}

/** All pair rooms with queued items — including queues that only the shelf holds. */
export function listRoomTaskPendingRooms(): string[] {
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
}

/** The sending side of the P2P manager this queue needs. */
export interface RoomTaskSender {
  sendRoomTaskUpsert(roomId: string, msg: RoomTaskUpsertMessage): Promise<boolean>;
  sendRoomTaskRemove(roomId: string, msg: RoomTaskRemoveMessage): Promise<boolean>;
  sendRoomTaskComment(roomId: string, msg: RoomTaskCommentMessage): Promise<boolean>;
}

const flushing = new Map<string, Promise<void>>();

/**
 * Re-send the queue of one pair room, in order; stop at the first failure.
 *
 * ONE flush per room at a time: the mount drain and the 'connected' flush both
 * call this, and before they ran side by side and sent every queued item twice.
 * A second call while one runs gets the running one.
 */
export function flushRoomTaskPendingQueue(manager: RoomTaskSender, roomId: string): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    for (const item of loadRoomTaskPending(roomId)) {
      let ok = false;
      if (item.kind === 'room_task_upsert') ok = await manager.sendRoomTaskUpsert(roomId, item.msg);
      else if (item.kind === 'room_task_remove') ok = await manager.sendRoomTaskRemove(roomId, item.msg);
      else if (item.kind === 'room_task_comment') ok = await manager.sendRoomTaskComment(roomId, item.msg);
      if (!ok) break;
      removeRoomTaskPending(roomId, item.kind, roomTaskPendingKey(item), item.msg);
    }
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
  return houseRolesAct<boolean>('handleRoomTaskUpsert', wire({ msg, sender: senderDeviceId }), RULES);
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
