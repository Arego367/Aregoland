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
import {
  upsertRoomTask,
  applyRemoveRoomTask,
  applyReceivedComment,
} from '@/app/lib/room-tasks';

// ── Pending-Outbox pro Room ─────────────────────────────────────────────────

const PENDING_PREFIX = 'aregoland_room_tasks_pending_';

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

function pendingItemKey(item: PendingRoomTaskItem): string {
  switch (item.kind) {
    case 'room_task_upsert':
    case 'room_task_remove':
      return `${item.spaceId}:${item.taskId}`;
    case 'room_task_comment':
      return `${item.spaceId}:${item.taskId}:${item.commentId}`;
  }
}

export function loadRoomTaskPending(roomId: string): PendingRoomTaskItem[] {
  try {
    return JSON.parse(
      localStorage.getItem(PENDING_PREFIX + roomId) ?? '[]',
    ) as PendingRoomTaskItem[];
  } catch {
    return [];
  }
}

export function addRoomTaskPending(roomId: string, item: PendingRoomTaskItem): void {
  const queue = loadRoomTaskPending(roomId);
  const key = pendingItemKey(item);
  // Dedupe: gleiche Art + gleicher Schlüssel ersetzen. Bei `room_task_upsert`
  // gewinnt damit das jüngere Paket (frischer `updatedAt`), Kommentare und
  // Lösch-Marker sind durch ihre ID eindeutig.
  const filtered = queue.filter((q) => !(q.kind === item.kind && pendingItemKey(q) === key));
  filtered.push(item);
  localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(filtered));
}

export function removeRoomTaskPending(
  roomId: string,
  kind: PendingRoomTaskItem['kind'],
  key: string,
): void {
  const queue = loadRoomTaskPending(roomId);
  const remaining = queue.filter((q) => !(q.kind === kind && pendingItemKey(q) === key));
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

export function listRoomTaskPendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
}

// ── Apply-Helper (Empfänger-Seite) ──────────────────────────────────────────

export function handleRoomTaskUpsert(msg: RoomTaskUpsertMessage): void {
  upsertRoomTask(msg.spaceId, msg.task);
}

export function handleRoomTaskRemove(msg: RoomTaskRemoveMessage): void {
  applyRemoveRoomTask(msg.spaceId, msg.taskId);
}

export function handleRoomTaskComment(msg: RoomTaskCommentMessage): void {
  applyReceivedComment(msg.spaceId, msg.comment);
}
