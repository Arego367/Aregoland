/**
 * Task Invitations — Outbox + Apply-Helper für eingeladene Aufgaben und Listen
 * (Tag-Modul Sub d, 1108d).
 *
 * Pattern wie `calendar-invitations.ts`: pro Peer-Room eine Pending-Queue,
 * damit Pakete bei offline-Peer aufgehoben und beim Reconnect nachgereicht
 * werden. Die Apply-Funktionen delegieren an `tasks.ts` — diese Schicht ist
 * nur das App-Glue zwischen P2P-Manager und Storage.
 *
 * Verteilungs-Logik (im App-Layer):
 *   - Sender → für jeden eingeladenen Peer pro `roomId = deriveRoomId(my, peer)`
 *     ein `task_invite`-Paket; Status-Updates broadcastet jedes Mitglied an
 *     die anderen Eingeladenen + den ursprünglichen Sender.
 */

import type {
  TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
  TaskInviteRevokeMessage,
  TaskInviteDeclineMessage,
} from "@/app/lib/p2p-manager";
import {
  applyReceivedInvite,
  applyReceivedListInvite,
  applyRemoteMemberStatus,
  applyRemoteInviteRevoke,
  applyRemoteInviteDecline,
} from "@/app/lib/tasks";

// ── Pending-Outbox pro Room ─────────────────────────────────────────────────

const PENDING_PREFIX = "aregoland_tasks_pending_";

export interface PendingTaskInvite {
  kind: "task_invite";
  taskId: string;
  msg: TaskInviteMessage;
}

export interface PendingTaskStatus {
  kind: "task_status_update";
  taskId: string;
  msg: TaskStatusUpdateMessage;
}

export interface PendingTaskListInvite {
  kind: "task_list_invite";
  listId: string;
  msg: TaskListInviteMessage;
}

export interface PendingTaskListItemStatus {
  kind: "task_list_item_status";
  // Schlüssel pro listId+taskId, sodass mehrere Items derselben Liste
  // koexistieren können.
  listId: string;
  taskId: string;
  msg: TaskListItemStatusMessage;
}

export interface PendingTaskInviteRevoke {
  kind: "task_invite_revoke";
  taskId: string;
  msg: TaskInviteRevokeMessage;
}

export interface PendingTaskInviteDecline {
  kind: "task_invite_decline";
  taskId: string;
  msg: TaskInviteDeclineMessage;
}

export type PendingTaskItem =
  | PendingTaskInvite
  | PendingTaskStatus
  | PendingTaskListInvite
  | PendingTaskListItemStatus
  | PendingTaskInviteRevoke
  | PendingTaskInviteDecline;

function pendingItemKey(item: PendingTaskItem): string {
  switch (item.kind) {
    case "task_invite":
    case "task_status_update":
    case "task_invite_revoke":
    case "task_invite_decline":
      return item.taskId;
    case "task_list_invite":
      return item.listId;
    case "task_list_item_status":
      return `${item.listId}:${item.taskId}`;
  }
}

export function loadTaskPending(roomId: string): PendingTaskItem[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]") as PendingTaskItem[];
  } catch {
    return [];
  }
}

export function addTaskPending(roomId: string, item: PendingTaskItem): void {
  const queue = loadTaskPending(roomId);
  const key = pendingItemKey(item);
  // Dedupe: gleiche Art + gleicher Schlüssel ersetzen (frischer Status gewinnt).
  const filtered = queue.filter((q) => !(q.kind === item.kind && pendingItemKey(q) === key));
  filtered.push(item);
  localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(filtered));
}

export function removeTaskPending(roomId: string, kind: PendingTaskItem["kind"], key: string): void {
  const queue = loadTaskPending(roomId);
  const remaining = queue.filter((q) => !(q.kind === kind && pendingItemKey(q) === key));
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

export function listTaskPendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
}

// ── Apply-Helper (Empfänger-Seite) ───────────────────────────────────────────

export function handleTaskInvite(
  msg: TaskInviteMessage,
  myDeviceId: string,
  myName: string,
): void {
  applyReceivedInvite(msg.task, myDeviceId, myName, msg.senderDeviceId);
}

export function handleTaskStatusUpdate(msg: TaskStatusUpdateMessage): void {
  applyRemoteMemberStatus(msg.taskId, {
    deviceId: msg.deviceId,
    name: msg.name,
    status: msg.status,
    updatedAt: msg.updatedAt,
  });
}

export function handleTaskListInvite(
  msg: TaskListInviteMessage,
  myDeviceId: string,
  myName: string,
): void {
  applyReceivedListInvite(msg.list, myDeviceId, myName, msg.senderDeviceId);
}

export function handleTaskInviteRevoke(msg: TaskInviteRevokeMessage): void {
  applyRemoteInviteRevoke(
    msg.taskId,
    msg.senderDeviceId,
    Date.parse(msg.deletedAt) || Date.now(),
  );
}

export function handleTaskInviteDecline(msg: TaskInviteDeclineMessage): void {
  applyRemoteInviteDecline(msg.taskId, msg.deviceId, msg.updatedAt);
}

export function handleTaskListItemStatus(msg: TaskListItemStatusMessage): void {
  // Item-Status entspricht semantisch einem Member-Status auf einer Aufgabe
  // (das Listen-Item ist eine Aufgabe mit `listId`).
  applyRemoteMemberStatus(msg.taskId, {
    deviceId: msg.deviceId,
    name: msg.name,
    status: msg.status,
    updatedAt: msg.updatedAt,
  });
}
