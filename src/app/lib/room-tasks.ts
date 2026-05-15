/**
 * Räume-Aufgaben — Storage + CRUD-Lib (1158a Foundation).
 *
 * Strukturell GETRENNT von persönlichen Aufgaben (1155-Cluster). Mitgliederkreis
 * ist der Raum, nicht eine 1:1-Einladung; Sync läuft über den bestehenden
 * Räume-Sync-Pfad (Signal Sender Keys < 1000 Mitglieder, MLS analog darüber).
 *
 * Storage-Layout (clientseitig, pro Raum):
 *   - `aregoland_room_tasks_<spaceId>`          → RoomTask[]
 *   - `aregoland_room_task_comments_<spaceId>`  → RoomTaskComment[]
 *
 * Pro-Raum-Listen halten den Lookup schlank. Verschlüsselung passiert beim
 * P2P-Versand (`p2p-manager`), nicht hier — Storage ist Klartext im Browser
 * wie alle anderen App-Daten (`aregoland_spaces`, `aregoland_tasks`, ...).
 */

import type {
  RoomTask,
  RoomTaskStatus,
  RoomTaskProofVisibility,
  RoomTaskComment,
} from '@/app/types';
import { isChildAccount } from '@/app/lib/child-lock';

// ── Storage-Keys ────────────────────────────────────────────────────────────

const TASK_PREFIX = 'aregoland_room_tasks_';
const COMMENT_PREFIX = 'aregoland_room_task_comments_';
const SPACES_KEY = 'aregoland_spaces';

function taskKey(spaceId: string): string {
  return TASK_PREFIX + spaceId;
}

function commentKey(spaceId: string): string {
  return COMMENT_PREFIX + spaceId;
}

// ── Raum-Lookup (für Rollen-Check) ──────────────────────────────────────────

interface SpaceMemberLite {
  aregolandId: string;
  role: string;
}

interface SpaceLite {
  id: string;
  template?: string;
  founderId?: string;
  members?: SpaceMemberLite[];
}

function loadSpace(spaceId: string): SpaceLite | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]') as SpaceLite[];
    return raw.find((s) => s && s.id === spaceId) ?? null;
  } catch {
    return null;
  }
}

// ── RoomTask CRUD ───────────────────────────────────────────────────────────

export function loadRoomTasks(spaceId: string): RoomTask[] {
  try {
    return JSON.parse(localStorage.getItem(taskKey(spaceId)) ?? '[]') as RoomTask[];
  } catch {
    return [];
  }
}

export function saveRoomTasks(spaceId: string, tasks: RoomTask[]): void {
  localStorage.setItem(taskKey(spaceId), JSON.stringify(tasks));
}

export function getRoomTask(spaceId: string, taskId: string): RoomTask | undefined {
  return loadRoomTasks(spaceId).find((t) => t.id === taskId);
}

export interface RoomTaskInput {
  title: string;
  description?: string;
  assignedTo: string[];
  dueDate?: string;
  status?: RoomTaskStatus;
  proofRequired?: boolean;
  proofVisibility?: RoomTaskProofVisibility;
  proofAttachmentId?: string;
  tags?: string[];
  createdBy: string;
}

export function addRoomTask(spaceId: string, input: RoomTaskInput): RoomTask {
  const now = new Date().toISOString();
  const task: RoomTask = {
    id: crypto.randomUUID(),
    spaceId,
    title: input.title,
    description: input.description,
    assignedTo: input.assignedTo ?? [],
    dueDate: input.dueDate,
    status: input.status ?? 'open',
    proofRequired: input.proofRequired ?? false,
    proofVisibility: input.proofVisibility ?? 'requester_and_assignee',
    proofAttachmentId: input.proofAttachmentId,
    tags: input.tags ?? [],
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
  };
  const all = loadRoomTasks(spaceId);
  all.push(task);
  saveRoomTasks(spaceId, all);
  return task;
}

export type RoomTaskPatch = Partial<Omit<RoomTask, 'id' | 'spaceId' | 'createdBy' | 'createdAt'>>;

export function updateRoomTask(
  spaceId: string,
  taskId: string,
  patch: RoomTaskPatch,
): RoomTask | undefined {
  const all = loadRoomTasks(spaceId);
  const idx = all.findIndex((t) => t.id === taskId);
  if (idx < 0) return undefined;
  const merged: RoomTask = {
    ...all[idx],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  all[idx] = merged;
  saveRoomTasks(spaceId, all);
  return merged;
}

export function removeRoomTask(spaceId: string, taskId: string): void {
  const remainingTasks = loadRoomTasks(spaceId).filter((t) => t.id !== taskId);
  saveRoomTasks(spaceId, remainingTasks);
  const remainingComments = loadRoomTaskComments(spaceId).filter((c) => c.roomTaskId !== taskId);
  saveRoomTaskComments(spaceId, remainingComments);
}

/**
 * Empfangs-Pfad: einkommende RoomTask aus dem Räume-Sync per LWW (`updatedAt`)
 * in den lokalen Topf mergen. Wenn lokal neuer → ignorieren.
 */
export function upsertRoomTask(spaceId: string, incoming: RoomTask): RoomTask {
  const all = loadRoomTasks(spaceId);
  const idx = all.findIndex((t) => t.id === incoming.id);
  if (idx < 0) {
    all.push(incoming);
    saveRoomTasks(spaceId, all);
    return incoming;
  }
  const local = all[idx];
  if ((incoming.updatedAt ?? '') < (local.updatedAt ?? '')) return local;
  all[idx] = incoming;
  saveRoomTasks(spaceId, all);
  return incoming;
}

/** Empfangs-Pfad: einkommende Lösch-Nachricht anwenden. Idempotent. */
export function applyRemoveRoomTask(spaceId: string, taskId: string): void {
  removeRoomTask(spaceId, taskId);
}

// ── RoomTaskComment CRUD ────────────────────────────────────────────────────

export function loadRoomTaskComments(spaceId: string): RoomTaskComment[] {
  try {
    return JSON.parse(localStorage.getItem(commentKey(spaceId)) ?? '[]') as RoomTaskComment[];
  } catch {
    return [];
  }
}

export function saveRoomTaskComments(spaceId: string, comments: RoomTaskComment[]): void {
  localStorage.setItem(commentKey(spaceId), JSON.stringify(comments));
}

export function getRoomTaskComments(spaceId: string, taskId: string): RoomTaskComment[] {
  return loadRoomTaskComments(spaceId).filter((c) => c.roomTaskId === taskId);
}

export interface RoomTaskCommentInput {
  roomTaskId: string;
  authorId: string;
  text: string;
  attachmentId?: string;
}

export function addRoomTaskComment(spaceId: string, input: RoomTaskCommentInput): RoomTaskComment {
  const comment: RoomTaskComment = {
    id: crypto.randomUUID(),
    roomTaskId: input.roomTaskId,
    authorId: input.authorId,
    text: input.text,
    attachmentId: input.attachmentId,
    createdAt: new Date().toISOString(),
  };
  const all = loadRoomTaskComments(spaceId);
  all.push(comment);
  saveRoomTaskComments(spaceId, all);
  return comment;
}

/**
 * Empfangs-Pfad: einkommender Kommentar wird per `id` dedupliziert. Kommentare
 * sind unveränderlich (append-only) — wer doppelt liefert, kriegt einen No-Op.
 */
export function applyReceivedComment(spaceId: string, comment: RoomTaskComment): RoomTaskComment {
  const all = loadRoomTaskComments(spaceId);
  if (all.some((c) => c.id === comment.id)) return comment;
  all.push(comment);
  saveRoomTaskComments(spaceId, all);
  return comment;
}

// ── Rollen-Check: createAllowed ─────────────────────────────────────────────

/**
 * Darf `userId` in `spaceId` Aufgaben erstellen? Default-Regel je Raum-Typ
 * gemäss 1158:
 *   - family / school / club / work / government / community / custom →
 *     `founder` + `admin` dürfen, `guest` nicht.
 *   - Kind-Konten (`isChildAccount()`) dürfen nie erstellen, nur ausführen.
 *
 * Sub b (1158b) bringt die per-Raum konfigurierbare Erweiterung; die
 * Foundation hält die einfache Default-Regel.
 */
export function createAllowed(spaceId: string, userId: string): boolean {
  if (isChildAccount()) return false;
  const space = loadSpace(spaceId);
  if (!space) return false;
  if (space.founderId === userId) return true;
  const me = (space.members ?? []).find((m) => m.aregolandId === userId);
  if (!me) return false;
  return me.role === 'founder' || me.role === 'admin';
}

/**
 * Mitglieder eines Raums — Helper für Fan-Out im App-Layer. Liefert die
 * AregolandIds aller Mitglieder ohne Duplikate, inklusive Gründer falls
 * nicht in der Members-Liste.
 */
export function loadRoomMemberIds(spaceId: string): string[] {
  const space = loadSpace(spaceId);
  if (!space) return [];
  const ids = new Set<string>();
  if (space.founderId) ids.add(space.founderId);
  for (const m of space.members ?? []) {
    if (m.aregolandId) ids.add(m.aregolandId);
  }
  return Array.from(ids);
}
