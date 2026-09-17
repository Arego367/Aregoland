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
  isRoomMember,
} from '@/app/lib/room-tasks';
import { loadIdentity } from '@/app/auth/identity';
import { writeLocal, localKeyFamily, localStorageKeys } from "@/app/lib/local-store";

// ── Pending-Outbox pro Room ─────────────────────────────────────────────────

const PENDING_PREFIX = 'aregoland_room_tasks_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Raum-Aufgaben-Pakete an Mitglieder.",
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
  writeLocal(pendingKey(roomId), JSON.stringify(filtered));
}

export function removeRoomTaskPending(
  roomId: string,
  kind: PendingRoomTaskItem['kind'],
  key: string,
): void {
  const queue = loadRoomTaskPending(roomId);
  const remaining = queue.filter((q) => !(q.kind === kind && pendingItemKey(q) === key));
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else writeLocal(pendingKey(roomId), JSON.stringify(remaining));
}

export function listRoomTaskPendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of localStorageKeys()) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
}

// ── Apply-Helper (Empfänger-Seite) ──────────────────────────────────────────

/**
 * Empfangs-Härtung — ZWEI Fragen, nicht eine.
 *
 * 205b/Befund 3 brachte die erste: bin ICH selbst Mitglied des angegebenen
 * Raums? Sie verhindert, dass ein 1:1-Kontakt über die Pair-Room gefälschte
 * Raum-Aufgaben/Kommentare für fremde Räume einschleust.
 *
 * 1262 bringt die zweite, die die ganze Zeit fehlte: ist der ABSENDER noch
 * Mitglied? Ohne sie nahm ein verbliebenes Mitglied die Aufgaben-Änderung eines
 * längst Rausgeworfenen an — der Rauswurf galt nur für den ehrlichen Client,
 * der von selbst aufhört, weil das Haus bei ihm weg ist. Ein umgebauter hört
 * nicht auf, und das ist der Unterschied zwischen einem Schalter und einem
 * Riegel (S12). Es ist dieselbe Frage wie im Kanal-Empfang und wird an
 * derselben Stelle beantwortet (`space-member-gate.ts`) — zwei Wege, eine Tür.
 *
 * DER ABSENDER STEHT NICHT IM PAKET, und das ist Absicht: er käme dann aus dem
 * Text, den der Absender selbst schreibt, und wäre wertlos. Er kommt aus der
 * Pair-Room-ID (`deriveRoomId(my, peer)`), über die das Paket transportiert
 * wurde — die ist aus beiden Geräte-IDs gebildet und trägt die 1:1-Signal-
 * Sitzung; wer darüber ankommt, hat sich damit ausgewiesen. Fehlt sie
 * (`null`), wird nicht angenommen: ohne belegbaren Absender gibt es keine
 * Mitgliedschaft zu prüfen, und Nicht-Wissen ist ein Nein (S10).
 */
function acceptedForSpace(spaceId: string, senderDeviceId: string | null | undefined): boolean {
  const me = loadIdentity();
  if (!me) return false;
  if (!isRoomMember(spaceId, me.deviceId)) return false;
  if (!senderDeviceId) return false;
  return isRoomMember(spaceId, senderDeviceId);
}

export function handleRoomTaskUpsert(
  msg: RoomTaskUpsertMessage,
  senderDeviceId: string | null | undefined,
): void {
  if (!acceptedForSpace(msg.spaceId, senderDeviceId)) return;
  upsertRoomTask(msg.spaceId, msg.task);
}

export function handleRoomTaskRemove(
  msg: RoomTaskRemoveMessage,
  senderDeviceId: string | null | undefined,
): void {
  if (!acceptedForSpace(msg.spaceId, senderDeviceId)) return;
  applyRemoveRoomTask(msg.spaceId, msg.taskId);
}

export function handleRoomTaskComment(
  msg: RoomTaskCommentMessage,
  senderDeviceId: string | null | undefined,
): void {
  if (!acceptedForSpace(msg.spaceId, senderDeviceId)) return;
  applyReceivedComment(msg.spaceId, msg.comment);
}
