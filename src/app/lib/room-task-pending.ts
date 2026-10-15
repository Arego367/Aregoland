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
  applyIncomingRoomTask,
  applyIncomingRoomTaskRemove,
  applyIncomingRoomTaskComment,
  isRoomMember,
} from '@/app/lib/room-tasks';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { placeLocalList, readLocalList, localKeyFamily, listLocalKeys } from "@/app/lib/local-store";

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

/** Read through the local-store door, so a queue the storage refused (and the shelf caught) is seen (P16). */
export function loadRoomTaskPending(roomId: string): PendingRoomTaskItem[] {
  return readLocalList<PendingRoomTaskItem>(PENDING_PREFIX + roomId);
}

/** The dedupe/remove key of a queued item — what `removeRoomTaskPending` expects. */
export function roomTaskPendingKey(item: PendingRoomTaskItem): string {
  return pendingItemKey(item);
}

/**
 * Queue an item for this pair room. `false` = it lies nowhere (neither stored
 * nor on the catch-up shelf), i.e. it is NOT queued (P16).
 */
export function addRoomTaskPending(roomId: string, item: PendingRoomTaskItem): boolean {
  const queue = loadRoomTaskPending(roomId);
  const key = pendingItemKey(item);
  // Dedupe: gleiche Art + gleicher Schlüssel ersetzen. Bei `room_task_upsert`
  // gewinnt damit das jüngere Paket (frischer `updatedAt`), Kommentare und
  // Lösch-Marker sind durch ihre ID eindeutig.
  let filtered = queue.filter((q) => !(q.kind === item.kind && pendingItemKey(q) === key));
  // A removal makes every queued upsert/comment of the same task pointless —
  // sent after it, they would only be refused (or, at an older peer, bring
  // the task back).
  if (item.kind === 'room_task_remove') {
    filtered = filtered.filter((q) => !(q.kind !== 'room_task_remove' && q.spaceId === item.spaceId && q.taskId === item.taskId));
  }
  filtered.push(item);
  return placeLocalList(pendingKey(roomId), filtered) !== 'nowhere';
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
  const queue = loadRoomTaskPending(roomId);
  const sent = msg === undefined ? null : JSON.stringify(msg);
  const remaining = queue.filter((q) => !(
    q.kind === kind && pendingItemKey(q) === key && (sent === null || JSON.stringify(q.msg) === sent)
  ));
  // An empty list drops the key — through `dropLocal`, which also clears a
  // shelved copy (a raw `removeItem` left it to be flushed back and re-sent).
  placeLocalList(pendingKey(roomId), remaining);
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
      removeRoomTaskPending(roomId, item.kind, pendingItemKey(item), item.msg);
    }
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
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
  const me = hausIdentity(spaceId); // 3301 (H5c): my device in this Haus
  if (!me) return false;
  if (!isRoomMember(spaceId, me.deviceId)) return false;
  if (!senderDeviceId) return false;
  return isRoomMember(spaceId, senderDeviceId);
}

/*
 * The three receivers return whether this device took the change; the caller
 * fires its change event only then. Membership is the first question (above),
 * the sender's RIGHT on the task the second (`room-tasks.ts`, receive rules):
 * any member may not delete or rewrite any task.
 */

function isSpaceIdOf(msg: unknown): msg is { spaceId: string } {
  return !!msg && typeof msg === 'object' && typeof (msg as { spaceId?: unknown }).spaceId === 'string';
}

export function handleRoomTaskUpsert(
  msg: RoomTaskUpsertMessage,
  senderDeviceId: string | null | undefined,
): boolean {
  if (!isSpaceIdOf(msg) || !acceptedForSpace(msg.spaceId, senderDeviceId)) return false;
  return applyIncomingRoomTask(msg.spaceId, msg.task, senderDeviceId as string);
}

export function handleRoomTaskRemove(
  msg: RoomTaskRemoveMessage,
  senderDeviceId: string | null | undefined,
): boolean {
  if (!isSpaceIdOf(msg) || !acceptedForSpace(msg.spaceId, senderDeviceId)) return false;
  return applyIncomingRoomTaskRemove(msg.spaceId, msg.taskId, msg.removedAt, senderDeviceId as string);
}

export function handleRoomTaskComment(
  msg: RoomTaskCommentMessage,
  senderDeviceId: string | null | undefined,
): boolean {
  if (!isSpaceIdOf(msg) || !acceptedForSpace(msg.spaceId, senderDeviceId)) return false;
  return applyIncomingRoomTaskComment(msg.spaceId, msg.comment, senderDeviceId as string);
}
