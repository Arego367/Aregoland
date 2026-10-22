/**
 * Räume-Aufgaben — Storage + CRUD-Lib (1158a Foundation).
 *
 * Strukturell GETRENNT von persönlichen Aufgaben (1155-Cluster). Mitgliederkreis
 * ist der Raum, nicht eine 1:1-Einladung; Sync läuft pro Raum-Mitglied einzeln
 * über 1:1-Datenkanäle (Fan-Out in `use-calendar-sync-outbox.ts`), jeweils mit
 * der 1:1-Verschlüsselung des Peers gesichert (`encryptForConn`: Signal-Session
 * oder ECDH-AES-GCM-Fallback) — KEIN Sender-Keys-/MLS-Gruppen-Pfad.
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
  RoomTaskAttachment,
  RoomTaskComment,
  RoomTaskAward,
} from '@/app/types';
import { isChildAccount } from '@/app/lib/child-lock';
import { bindingFor } from '@/app/lib/identities/registry';
import { readIdentityKeys } from '@/app/lib/identities/keys';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { sanitizeIncomingRoomTaskAttachment } from '@/app/lib/room-task-attachments';
import { SpaceVersionStore } from '@/app/lib/gossip';
import { nextOccurrenceAfter } from '@/app/lib/rrule';
import { isMyChild } from '@/app/lib/space-child-guardians';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { memberHasDevice, memberRoleList, SPACES_KEY } from "@/app/lib/spaces-domain";
import { isSpaceMemberDevice } from "@/app/lib/space-member-gate";
import { writeLocal, placeLocal, readLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";
import { isFounderSender } from "@/app/lib/founder-acting";

// ── Storage-Keys ────────────────────────────────────────────────────────────

const TASK_PREFIX = 'aregoland_room_tasks_';
const COMMENT_PREFIX = 'aregoland_room_task_comments_';
const IDENTITY_KEY = 'aregoland_identity';

/**
 * Eigene Geräte-ID, roh aus dem Identitäts-Blob.
 *
 * Bewusst NICHT über `loadIdentity` aus `@/app/auth/identity`: dieses Modul
 * hängt am nativen Bridge-Modul, das beim Import `window` liest. `spaces-domain`
 * importiert `room-tasks`, also zöge jeder Konsument von `spaces-domain` diese
 * Kette mit — und Tests, die `spaces-domain` ohne Browser-Umgebung importieren,
 * bräche der Import. Aus demselben Grund ist oben schon `SPACES_KEY` dupliziert
 * statt importiert: diese Datei bleibt absichtlich leichtgewichtig.
 */
/**
 * 3301 (H5c): my device id in a Haus — the device of the identity the Haus is
 * bound to (a profile's), else this device's own. Same resolution as
 * `hausIdentity`, read from the two light stores (no identity module).
 */
function loadMyDeviceIdIn(spaceId: string): string | null {
  const bound = bindingFor('haus', spaceId);
  if (bound && bound.identityId !== activeSignalIdentityId()) {
    const dev = readIdentityKeys(bound.identityId)?.deviceId;
    if (dev) return dev;
  }
  return loadMyDeviceId();
}

function loadMyDeviceId(): string | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? 'null') as { deviceId?: string } | null;
    return typeof parsed?.deviceId === 'string' && parsed.deviceId ? parsed.deviceId : null;
  } catch {
    return null;
  }
}

const taskKeyOf = localKeyFamily(TASK_PREFIX, {
  stays: "unserved",
  why: "Raum-Aufgaben gehen an die Haupt-Geräte der Mitglieder; die eigenen Zweitgeräte stehen dort nicht (Zustell-Achse).",
});
const commentKeyOf = localKeyFamily(COMMENT_PREFIX, {
  stays: "unserved",
  why: "Kommentare zu Raum-Aufgaben gehen an die Haupt-Geräte der Mitglieder; die eigenen Zweitgeräte stehen dort nicht (Zustell-Achse).",
});
const TOMBSTONE_PREFIX = 'aregoland_room_task_tombstones_';
const tombstoneKeyOf = localKeyFamily(TOMBSTONE_PREFIX, {
  stays: "marker",
  why: "Lösch-Marker je Haus (Aufgaben-ID → Löschzeit): verhindert, dass ein verspätetes Paket eine gelöschte Raum-Aufgabe wieder anlegt. Reine Buchführung dieses Geräts.",
});

function taskKey(spaceId: string): LocalKey {
  return taskKeyOf(spaceId);
}

function commentKey(spaceId: string): LocalKey {
  return commentKeyOf(spaceId);
}

// ── Raum-Lookup (für Rollen-Check) ──────────────────────────────────────────

interface SpaceMemberLite {
  deviceId: string;
  role: string;
  roles?: string[];
  memberDevices?: { devices?: Array<{ deviceId?: string }> };
  // 1172c: Belohnungs-Ledger pro Kind — ein Eintrag je gutgeschriebenem
  // Aufgaben-Vorkommen, gepflegt in `awardRoomTaskCompletion`. Punkte/Serie
  // werden daraus abgeleitet (`getRewardBalance`); Nicht-Kind-Mitglieder lassen
  // das Feld undefined.
  rewardAwards?: RoomTaskAward[];
  // Bestands-Bilanz vor dem Ledger-Umbau — strikt lokal, wird beim nächsten
  // Award in den Ledger gehoben (`liftLegacyBalance`).
  points?: number;
  streak?: number;
  lastTaskDoneDay?: string;
}

interface SpaceLite {
  id: string;
  template?: string;
  founderId?: string;
  members?: SpaceMemberLite[];
}

function loadSpace(spaceId: string): SpaceLite | null {
  try {
    const raw = JSON.parse(readLocal(SPACES_KEY) ?? '[]') as SpaceLite[];
    if (!Array.isArray(raw)) return null;
    return raw.find((s) => s && s.id === spaceId) ?? null;
  } catch {
    return null;
  }
}

// ── RoomTask CRUD ───────────────────────────────────────────────────────────

/**
 * Read through `readLocal`, the same door `saveRoomTasks` writes through: a
 * list the storage refused lies on the catch-up shelf and is only visible
 * there (P16). Reading `localStorage` directly would rebuild the next save
 * from the stale list and drop the shelved change.
 */
export function loadRoomTasks(spaceId: string): RoomTask[] {
  try {
    const parsed = JSON.parse(readLocal(taskKey(spaceId)) ?? '[]');
    return Array.isArray(parsed) ? (parsed as RoomTask[]) : [];
  } catch {
    return [];
  }
}

/** `false` = the list lies nowhere (neither stored nor on the shelf). */
export function saveRoomTasks(spaceId: string, tasks: RoomTask[]): boolean {
  return placeLocal(taskKey(spaceId), JSON.stringify(tasks)) !== 'nowhere';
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
  proofAttachment?: RoomTaskAttachment;
  tags?: string[];
  createdBy: string;
  // 1171a: Vorraum-Sicht — Aufgabe ist für Gäste sichtbar wenn `true`.
  public?: boolean;
  // 1172b: RFC-5545-RRULE-String (siehe rrule.ts). Nur sinnvoll mit `dueDate`.
  recurrence?: string;
  // 1172c: Belohnungs-Punkte für Kind-Mitglieder beim Erledigen — siehe
  // `awardRoomTaskCompletion`. Undefined heißt „keine Belohnung".
  rewardPoints?: number;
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
    proofAttachment: input.proofAttachment,
    tags: input.tags ?? [],
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    public: input.public ?? false,
    recurrence: input.recurrence,
    // 6.34e: Serien-Anker = dueDate beim Anlegen. Bleibt fix, während das
    // dueDate beim Erledigen wandert — so zählt COUNT ab dem echten Start.
    recurrenceStart: input.recurrence && input.dueDate ? input.dueDate : undefined,
    rewardPoints: input.rewardPoints,
  };
  const all = loadRoomTasks(spaceId);
  all.push(task);
  saveRoomTasks(spaceId, all);
  return task;
}

/**
 * Stabile ID des Vorkommens, das gerade erledigt wird — der Dedup-Schlüssel des
 * Belohnungs-Ledgers ({@link RoomTaskAward}).
 *
 * Bei einer Serie identifiziert erst `dueDate` das einzelne Vorkommen (die
 * `id` bleibt über alle Wiederholungen gleich), bei einer einfachen Aufgabe
 * reicht die `id`. Muss VOR dem Vorrücken gebildet werden, sonst zeigt sie
 * schon auf das nächste Vorkommen.
 */
export function roomTaskOccurrenceId(task: RoomTask): string {
  return task.recurrence && task.dueDate ? `${task.id}:${task.dueDate}` : task.id;
}

/**
 * 1172b — Erledigen einer wiederkehrenden RoomTask: rückt `dueDate` auf das
 * nächste Vorkommen (`nextOccurrenceAfter`), setzt Status zurück auf `open`,
 * verwirft den Nachweis-Anhang (S3-Cleanup macht der Caller) und liefert die
 * neue Task. Ohne `recurrence` oder ohne nächstes Vorkommen läuft die Funktion
 * auf `status === 'done'` (Standard-Erledigt-Pfad).
 *
 * Liefert `{ task, advanced }`: `advanced === true` heisst „neues dueDate
 * gesetzt, Serie läuft weiter", `false` heisst „Serie ausgelaufen oder keine
 * Wiederholung" — in dem Fall ist Status `done`.
 *
 * `occurrenceId` benennt das SOEBEN erledigte Vorkommen (vor dem Vorrücken
 * gebildet) und geht als Dedup-Schlüssel an `awardRoomTaskCompletion` — hier
 * gebildet statt beim Aufrufer, weil nur diese Funktion sicher weiss, welches
 * Vorkommen sie gerade abgeschlossen hat.
 */
export function completeRoomTaskOccurrence(
  spaceId: string,
  taskId: string,
): { task: RoomTask; advanced: boolean; awarded: boolean; occurrenceId: string } | undefined {
  const all = loadRoomTasks(spaceId);
  const idx = all.findIndex((t) => t.id === taskId);
  if (idx < 0) return undefined;
  const current = all[idx];
  const now = new Date().toISOString();
  const hasReward = (current.rewardPoints ?? 0) > 0;
  const occurrenceId = roomTaskOccurrenceId(current);

  if (current.recurrence && current.dueDate) {
    // 6.34e: Anker ist der ORIGINAL-Serienstart, nicht das (wandernde) dueDate.
    // Sonst zählt expandRecurrence COUNT bei jedem Erledigen vom neuen dueDate
    // neu und die Serie liefe endlos. Bestand ohne Anker → Fallback dueDate
    // (für COUNT-lose Serien deckungsgleich).
    const anchor = current.recurrenceStart ?? current.dueDate;
    const next = nextOccurrenceAfter(anchor, current.recurrence, current.dueDate);
    if (next) {
      // 6.34a: Neues Vorkommen — `rewardedAt` zurücksetzen, damit die nächste
      // Instanz wieder Punkte vergeben darf (gewollte Mehrfach-Vergabe pro
      // Serie). Das gerade erledigte Vorkommen löst einen frischen Award aus.
      const advanced: RoomTask = {
        ...current,
        dueDate: next,
        status: 'open',
        proofAttachment: undefined,
        rewardedAt: undefined,
        updatedAt: now,
      };
      all[idx] = advanced;
      saveRoomTasks(spaceId, all);
      return { task: advanced, advanced: true, awarded: hasReward, occurrenceId };
    }
  }

  // 6.34a: Punkte nur beim ersten `done` dieses Vorkommens — ein Reopen-Zyklus
  // (`done` → „Wieder öffnen" → `done`) einer normalen Aufgabe vergibt nicht
  // erneut. `rewardedAt` merkt sich die bereits erfolgte Gutschrift.
  const alreadyRewarded = !!current.rewardedAt;
  const awarded = hasReward && !alreadyRewarded;
  const done: RoomTask = {
    ...current,
    status: 'done',
    updatedAt: now,
    rewardedAt: awarded ? now : current.rewardedAt,
  };
  all[idx] = done;
  saveRoomTasks(spaceId, all);
  return { task: done, advanced: false, awarded, occurrenceId };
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
  const prev = all[idx];
  const merged: RoomTask = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  // 6.34e: Serien-Anker pflegen. Editor-Edits liefern recurrence + dueDate stets
  // mit; ändert sich eine der beiden (Serie neu definiert) oder fehlt der Anker
  // noch, wird er auf das aktuelle dueDate gesetzt. Wird recurrence entfernt,
  // fällt auch der Anker weg. Unveränderte Edits lassen den Original-Anker stehen.
  if (merged.recurrence && merged.dueDate) {
    const recurrenceChanged =
      patch.recurrence !== undefined && patch.recurrence !== prev.recurrence;
    const dueDateChanged = patch.dueDate !== undefined && patch.dueDate !== prev.dueDate;
    if (!merged.recurrenceStart || recurrenceChanged || dueDateChanged) {
      merged.recurrenceStart = merged.dueDate;
    }
  } else {
    merged.recurrenceStart = undefined;
  }
  all[idx] = merged;
  saveRoomTasks(spaceId, all);
  return merged;
}

/**
 * Delete a task and its comments, and leave a tombstone. Without it a late
 * upsert or comment from a peer that has not seen the deletion yet would
 * re-create the task on this device only (1:1 fan-out has no order across
 * peers), and the house would diverge for good.
 */
export function removeRoomTask(spaceId: string, taskId: string, deletedAt?: string): void {
  writeRoomTaskTombstone(spaceId, taskId, deletedAt ?? new Date().toISOString());
  const remainingTasks = loadRoomTasks(spaceId).filter((t) => t.id !== taskId);
  saveRoomTasks(spaceId, remainingTasks);
  const remainingComments = loadRoomTaskComments(spaceId).filter((c) => c.roomTaskId !== taskId);
  saveRoomTaskComments(spaceId, remainingComments);
}

// ── Tombstones ──────────────────────────────────────────────────────────────

/** How many tombstones a house keeps (newest first); task ids are UUIDs, so an old one dropping out is harmless in practice. */
const TOMBSTONE_CAP = 1000;

function loadRoomTaskTombstones(spaceId: string): Record<string, string> {
  try {
    const parsed = JSON.parse(readLocal(tombstoneKeyOf(spaceId)) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeRoomTaskTombstone(spaceId: string, taskId: string, deletedAt: string): void {
  const all = loadRoomTaskTombstones(spaceId);
  const before = all[taskId];
  if (before && before >= deletedAt) return;
  all[taskId] = deletedAt;
  const entries = Object.entries(all);
  const kept = entries.length > TOMBSTONE_CAP
    ? Object.fromEntries(entries.sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)).slice(0, TOMBSTONE_CAP))
    : all;
  writeLocal(tombstoneKeyOf(spaceId), JSON.stringify(kept));
}

/** Was this task deleted in this house (on this device's knowledge)? Deletion wins over any later edit. */
export function isRoomTaskTombstoned(spaceId: string, taskId: string): boolean {
  return typeof loadRoomTaskTombstones(spaceId)[taskId] === 'string';
}

/**
 * Stabile Serialisierung mit sortierten Schlüsseln — unabhängig von der
 * Schlüssel-Reihenfolge (lokal gebautes vs. vom Draht geparstes Objekt liefern
 * denselben String). Für den LWW-Gleichstands-Tiebreak in `mergeRoomTask` und den
 * Feld-Vergleich der Empfangs-Regel (`canonicalWithout`).
 */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/**
 * LWW merge of an already JUDGED incoming task (see {@link applyIncomingRoomTask}).
 * Wenn lokal neuer → ignorieren.
 *
 * Bei exakt gleichem `updatedAt` (gleiche Millisekunde, zwei parallele Editoren)
 * entscheidet ein deterministischer Tiebreak über die kanonische Serialisierung:
 * die lexikografisch größere Version gewinnt. So konvergieren alle Peers auf
 * dieselbe Version — egal in welcher Reihenfolge die Pakete ankommen.
 *
 * Returns whether the incoming version was stored.
 */
function mergeRoomTask(spaceId: string, incoming: RoomTask): boolean {
  const all = loadRoomTasks(spaceId);
  const idx = all.findIndex((t) => t.id === incoming.id);
  if (idx < 0) {
    all.push(incoming);
    return saveRoomTasks(spaceId, all);
  }
  const local = all[idx];
  const incomingUpdatedAt = incoming.updatedAt ?? '';
  const localUpdatedAt = local.updatedAt ?? '';
  if (incomingUpdatedAt < localUpdatedAt) return false;
  if (incomingUpdatedAt === localUpdatedAt && canonicalJson(incoming) <= canonicalJson(local)) {
    return false;
  }
  all[idx] = incoming;
  return saveRoomTasks(spaceId, all);
}

// ── Receive rules (who may change what) ─────────────────────────────────────
//
// The sender comes from the pair room (`room-task-pending.ts`), never from the
// packet, and is already known to be a member. These rules decide what that
// member may do with a task — the UI gates (`createAllowed`) are only a switch
// on an honest client, the receiver is the bolt (S12):
//   * new task: founder/admin only, never a child account;
//   * existing task: founder/admin or the creator may change it (only
//     founder/admin may change `rewardPoints`); an assignee may change only
//     `status`, `proofAttachment`, `updatedAt`, `rewardedAt` and move `dueDate`
//     forward on a recurring task (completing an occurrence); nobody else;
//   * `id`, `spaceId`, `createdBy`, `createdAt` never change;
//   * remove: founder/admin or the creator; deletion wins (tombstone);
//   * comment: the author must be the sender, the task must exist.

/** Clock tolerance for a peer's `updatedAt` before it is clamped. */
const UPDATED_AT_TOLERANCE_MS = 5 * 60 * 1000;
const MAX_ID_LEN = 200;
const MAX_TITLE_LEN = 1000;
const MAX_TEXT_LEN = 20000;
const MAX_LIST_LEN = 500;
const MAX_REWARD_POINTS = 10000;
const ROOM_TASK_STATUSES: readonly string[] = ['open', 'in_progress', 'done', 'rejected'];
const PROOF_VISIBILITIES: readonly string[] = ['requester_and_assignee', 'whole_space'];

function isId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_ID_LEN;
}

function isOptString(v: unknown, max: number): boolean {
  return v === undefined || (typeof v === 'string' && v.length <= max);
}

function isStringList(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= MAX_LIST_LEN && v.every((x) => isId(x));
}

/** Parse a peer timestamp; `null` = not a usable time. Future times are clamped to now + tolerance. */
function clampPeerTime(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 64) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  const max = Date.now() + UPDATED_AT_TOLERANCE_MS;
  return ms > max ? new Date(max).toISOString() : v;
}

/** Shape check of a task off the wire. Returns the task with a clamped `updatedAt`, or `null`. */
function sanitizeIncomingTask(raw: unknown, spaceId: string): RoomTask | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const t = raw as Partial<RoomTask> & Record<string, unknown>;
  if (!isId(t.id) || t.spaceId !== spaceId) return null;
  if (typeof t.title !== 'string' || t.title.length > MAX_TITLE_LEN) return null;
  if (!isOptString(t.description, MAX_TEXT_LEN)) return null;
  if (!isStringList(t.assignedTo)) return null;
  if (!isOptString(t.dueDate, 64) || !isOptString(t.recurrence, 2000) || !isOptString(t.recurrenceStart, 64)) return null;
  if (typeof t.status !== 'string' || !ROOM_TASK_STATUSES.includes(t.status)) return null;
  if (t.proofRequired !== undefined && typeof t.proofRequired !== 'boolean') return null;
  if (t.proofVisibility !== undefined && !PROOF_VISIBILITIES.includes(t.proofVisibility as string)) return null;
  // The attachment record comes from the author: re-check its whole shape (key, iv, house-bound s3Key,
  // allowed MIME type) here, not only when it is opened.
  let proofAttachment: RoomTask['proofAttachment'];
  if (t.proofAttachment !== undefined) {
    proofAttachment = sanitizeIncomingRoomTaskAttachment(t.proofAttachment, spaceId);
    if (!proofAttachment) return null;
  }
  if (t.tags !== undefined && !(Array.isArray(t.tags) && t.tags.length <= MAX_LIST_LEN && t.tags.every((x) => typeof x === 'string' && x.length <= MAX_TITLE_LEN))) return null;
  if (!isId(t.createdBy) || typeof t.createdAt !== 'string') return null;
  if (t.public !== undefined && typeof t.public !== 'boolean') return null;
  if (t.rewardPoints !== undefined
    && !(typeof t.rewardPoints === 'number' && Number.isFinite(t.rewardPoints) && t.rewardPoints >= 0 && t.rewardPoints <= MAX_REWARD_POINTS)) return null;
  if (t.rewardedAt !== undefined && typeof t.rewardedAt !== 'string') return null;
  const updatedAt = clampPeerTime(t.updatedAt);
  if (!updatedAt) return null;
  return { ...(t as RoomTask), updatedAt, ...(proofAttachment ? { proofAttachment } : {}) };
}

interface SenderStanding {
  /** The sender's member entry (also found via a sibling device), if any. */
  member: SpaceMemberLite | undefined;
  /** Founder or admin, and not a child account. */
  privileged: boolean;
  /** Does this device id belong to the sender (same device or a sibling of the sender's member entry)? */
  owns: (deviceId: string | undefined) => boolean;
}

function senderStanding(space: SpaceLite, senderId: string): SenderStanding {
  const members = space.members ?? [];
  const member = members.find((m) => m && m.deviceId === senderId)
    ?? members.find((m) => m && memberHasDevice(m, senderId));
  const founderMember = space.founderId ? members.find((m) => m && m.deviceId === space.founderId) : undefined;
  const isFounder = !!space.founderId
    && (space.founderId === senderId || (!!founderMember && memberHasDevice(founderMember, senderId)));
  const roles = member ? memberRoleList(member as Parameters<typeof memberRoleList>[0]) : [];
  // 3404: no device knows any more whether another member is a child, so a
  // child that a founder made admin counts as admin like anyone (Aras 3404f:
  // no house-side child rule; the child is protected on its own phone).
  const privileged = isFounder || roles.includes('founder') || roles.includes('admin');
  const owns = (deviceId: string | undefined): boolean =>
    !!deviceId && (deviceId === senderId || (!!member && memberHasDevice(member, deviceId)));
  return { member, privileged, owns };
}

/** Everything of a task except the given fields, canonically serialised. */
function canonicalWithout(task: RoomTask, fields: readonly string[]): string {
  const copy: Record<string, unknown> = { ...task };
  for (const f of fields) delete copy[f];
  return canonicalJson(copy);
}

const ASSIGNEE_FIELDS: readonly string[] = ['status', 'proofAttachment', 'updatedAt', 'rewardedAt', 'dueDate'];

/**
 * Receive path for `room_task_upsert`: shape check, sender rights, tombstone,
 * then LWW. Returns whether this device took the change.
 */
export function applyIncomingRoomTask(spaceId: string, raw: unknown, senderId: string): boolean {
  const space = loadSpace(spaceId);
  if (!space || !senderId) return false;
  const incoming = sanitizeIncomingTask(raw, spaceId);
  if (!incoming) return false;
  // Deletion wins: a late edit from a peer that had not seen the removal yet
  // must not bring the task back on this device only.
  if (isRoomTaskTombstoned(spaceId, incoming.id)) return false;
  const standing = senderStanding(space, senderId);
  const local = loadRoomTasks(spaceId).find((t) => t.id === incoming.id);

  if (!local) {
    return standing.privileged ? mergeRoomTask(spaceId, incoming) : false;
  }

  if (incoming.createdBy !== local.createdBy || incoming.createdAt !== local.createdAt) return false;

  let next = incoming;
  const isCreator = standing.owns(local.createdBy);
  const isAssignee = (local.assignedTo ?? []).some((id) => standing.owns(id));
  if (standing.privileged) {
    // full edit
  } else if (isCreator) {
    if ((incoming.rewardPoints ?? 0) !== (local.rewardPoints ?? 0)) return false;
  } else if (isAssignee) {
    // A legacy series without anchor gets it filled in on the assignee's
    // device by `updateRoomTask` — that one-time fill is not an edit.
    const anchorFill = !local.recurrenceStart && !!local.recurrence && incoming.recurrenceStart === local.dueDate;
    const fields = anchorFill ? [...ASSIGNEE_FIELDS, 'recurrenceStart'] : ASSIGNEE_FIELDS;
    if (canonicalWithout(incoming, fields) !== canonicalWithout(local, fields)) return false;
    // The due date may only move forward, and only on a recurring task (an
    // occurrence was completed and the series advanced).
    if (incoming.dueDate !== local.dueDate) {
      if (!local.recurrence || !incoming.dueDate || !local.dueDate || incoming.dueDate <= local.dueDate) return false;
    }
  } else {
    return false;
  }

  // Restricted proof: members who are neither creator nor assignee only ever
  // hold the task with the proof stripped. Their copy says nothing about the
  // proof, so it must not wipe it — keep ours, unless the occurrence moved on
  // (completing a recurring task drops the proof on purpose).
  const senderEntitled = isCreator || isAssignee;
  if (!senderEntitled && !next.proofAttachment && local.proofAttachment
    && local.proofVisibility === 'requester_and_assignee' && next.dueDate === local.dueDate) {
    next = { ...next, proofAttachment: local.proofAttachment };
  }
  return mergeRoomTask(spaceId, next);
}

/**
 * Receive path for `room_task_remove`: founder/admin or the task's creator.
 * Leaves a tombstone; a founder/admin removal of a task this device does not
 * hold (yet) is remembered, so the late upsert cannot create it.
 */
export function applyIncomingRoomTaskRemove(
  spaceId: string,
  taskId: unknown,
  removedAt: unknown,
  senderId: string,
): boolean {
  const space = loadSpace(spaceId);
  if (!space || !senderId || !isId(taskId)) return false;
  const standing = senderStanding(space, senderId);
  const local = loadRoomTasks(spaceId).find((t) => t.id === taskId);
  const allowed = standing.privileged || (!!local && standing.owns(local.createdBy));
  if (!allowed) return false;
  removeRoomTask(spaceId, taskId, clampPeerTime(removedAt) ?? new Date().toISOString());
  return true;
}

// ── RoomTaskComment CRUD ────────────────────────────────────────────────────

export function loadRoomTaskComments(spaceId: string): RoomTaskComment[] {
  try {
    const parsed = JSON.parse(readLocal(commentKey(spaceId)) ?? '[]');
    return Array.isArray(parsed) ? (parsed as RoomTaskComment[]) : [];
  } catch {
    return [];
  }
}

/** `false` = the list lies nowhere (neither stored nor on the shelf). */
export function saveRoomTaskComments(spaceId: string, comments: RoomTaskComment[]): boolean {
  return placeLocal(commentKey(spaceId), JSON.stringify(comments)) !== 'nowhere';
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
 *
 * The author must be the proven sender (or one of the sender's sibling
 * devices), and the task must exist here and not be deleted — an orphan
 * comment would never be cleaned up. Returns whether the comment is held.
 */
export function applyIncomingRoomTaskComment(spaceId: string, raw: unknown, senderId: string): boolean {
  const space = loadSpace(spaceId);
  if (!space || !senderId) return false;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const c = raw as Partial<RoomTaskComment>;
  if (!isId(c.id) || !isId(c.roomTaskId) || !isId(c.authorId)) return false;
  if (typeof c.text !== 'string' || c.text.length > MAX_TEXT_LEN) return false;
  if (!isOptString(c.attachmentId, MAX_ID_LEN)) return false;
  const createdAt = clampPeerTime(c.createdAt);
  if (!createdAt) return false;
  if (!senderStanding(space, senderId).owns(c.authorId)) return false;
  if (isRoomTaskTombstoned(spaceId, c.roomTaskId)) return false;
  if (!loadRoomTasks(spaceId).some((t) => t.id === c.roomTaskId)) return false;
  const all = loadRoomTaskComments(spaceId);
  if (all.some((x) => x.id === c.id)) return true;
  all.push({
    id: c.id,
    roomTaskId: c.roomTaskId,
    authorId: c.authorId,
    text: c.text,
    ...(c.attachmentId ? { attachmentId: c.attachmentId } : {}),
    createdAt,
  });
  return saveRoomTaskComments(spaceId, all);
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
  if (isFounderSender(space, userId)) return true; // 3510ab: any founder device
  const me = (space.members ?? []).find(m => memberHasDevice(m, userId));
  if (!me) return false;
  const roles = memberRoleList(me as Parameters<typeof memberRoleList>[0]);
  return roles.includes('founder') || roles.includes('admin');
}

/**
 * Ist `userId` Mitglied (oder Gründer) von `spaceId`?
 *
 * 1262: Die Antwort liegt jetzt in `space-member-gate.ts` — der einen Stelle,
 * die diese Frage für ALLE Empfangswege beantwortet (Kanal-Nachricht,
 * Raum-Aufgabe, alles Künftige). Hier steht nur noch der Name, unter dem der
 * Aufgaben-Teil sie kennt. Zwei eigene Fassungen derselben Frage waren genau
 * das Problem: die eine wurde geprüft, die andere fragte etwas anderes.
 *
 * Der Empfangspfad (`room-task-pending.ts`) stellt sie zweimal — einmal für
 * mich, einmal für den Absender. Begründung dort.
 */
export function isRoomMember(spaceId: string, userId: string): boolean {
  return isSpaceMemberDevice(spaceId, userId);
}

/**
 * Mitglieder eines Raums — Helper für Fan-Out im App-Layer. Liefert die
 * DeviceIds aller Mitglieder ohne Duplikate, inklusive Gründer falls
 * nicht in der Members-Liste.
 */
export function loadRoomMemberIds(spaceId: string): string[] {
  const space = loadSpace(spaceId);
  if (!space) return [];
  const ids = new Set<string>();
  if (space.founderId) ids.add(space.founderId);
  for (const m of space.members ?? []) {
    if (m.deviceId) ids.add(m.deviceId);
  }
  return Array.from(ids);
}

/**
 * Visibility-aware Fan-Out für `room_task_upsert` (1158e).
 *
 * - `whole_space` (oder kein Attachment): volle Task an alle Mitglieder.
 * - `requester_and_assignee` + Attachment: volle Task nur an Aufgabensteller
 *   + Zugewiesene; an alle anderen wird `proofAttachment` gestrippt verteilt.
 *
 * Wir streuen den Per-Attachment-Key trotzdem nur an Berechtigte — auch
 * wenn die S3-Datei verschlüsselt liegt, soll der Schlüssel nicht breiter
 * verteilt werden als nötig.
 */
export function fanOutRoomTaskUpsert(spaceId: string, task: RoomTask): void {
  // 3510ef: the full task to the house's node too, which keeps it for members
  // who are away (node-room-tasks.ts); it strips the proof per recipient itself.
  void import('@/app/lib/node-room-tasks').then((m) => m.handRoomTaskToNodes(spaceId, { op: 'upsert', task })).catch(() => {});
  const allMembers = loadRoomMemberIds(spaceId);
  const restricted =
    !!task.proofAttachment && task.proofVisibility === 'requester_and_assignee';

  if (!restricted) {
    window.dispatchEvent(
      new CustomEvent('aregoland-send-room-task-upsert', {
        detail: {
          msg: { _t: 'room_task_upsert', spaceId, task },
          recipientDeviceIds: allMembers,
        },
      }),
    );
    return;
  }

  const allowed = new Set<string>([task.createdBy, ...task.assignedTo]);
  const allowedList = allMembers.filter((id) => allowed.has(id));
  const restList = allMembers.filter((id) => !allowed.has(id));

  if (allowedList.length > 0) {
    window.dispatchEvent(
      new CustomEvent('aregoland-send-room-task-upsert', {
        detail: {
          msg: { _t: 'room_task_upsert', spaceId, task },
          recipientDeviceIds: allowedList,
        },
      }),
    );
  }
  if (restList.length > 0) {
    const stripped: RoomTask = { ...task, proofAttachment: undefined };
    window.dispatchEvent(
      new CustomEvent('aregoland-send-room-task-upsert', {
        detail: {
          msg: { _t: 'room_task_upsert', spaceId, task: stripped },
          recipientDeviceIds: restList,
        },
      }),
    );
  }
}

// ── Belohnungssystem (1172c) ────────────────────────────────────────────────
//
// Kind-Mitglieder in Räumen mit Belohnungssystem (Familien-Räume oder Räume
// mit mindestens einem markierten Kind) sammeln Punkte/Sterne/Streaks für
// erledigte Aufgaben. Reine UX — keine Sucht-Mechaniken (keine globale
// Rangliste, keine Popup-Effekte). Sichtbar im Profil-Tab des Kindes (6.41)
// und für Verwalter in der DayView-Sektion „Aufgaben für [Kindname]" (6.34d).
//
// Storage: Belohnungs-Ledger (`rewardAwards`) auf dem `SpaceMember`-Eintrag in
// `aregoland_spaces` — ein Eintrag je gutgeschriebenem Aufgaben-Vorkommen.
// Punkte, Sterne, Serie und letzter Erledigungstag werden daraus ABGELEITET
// (`getRewardBalance`) und nirgends als Zähler fortgeschrieben.
//
// Warum Ledger statt Zähler: Punkte vergibt das Gerät, das die Aufgabe auf
// `done` setzt — mal das Kind selbst, mal der Aufgabensteller beim Akzeptieren
// des Nachweises. Auf einem geteilten `points`-Zähler wäre jeder Award ein
// Read-modify-write auf repliziertem Zustand: vergeben zwei Geräte je einen
// Award, bevor sie sich sehen, überlebt nur einer (5 + 3 → 5 statt 8). Über die
// Vorkommens-`id` vereinigt (`mergeSpaceMembers`) ist der Merge dagegen
// verlustfrei, reihenfolge-unabhängig und dedupliziert nebenbei den Fall, dass
// Kind und Elternteil dieselbe Aufgabe abhaken. Gleiches Muster wie das
// Kassenbuch beim Taschengeld (`pocket-money.ts`).
//
// Sync: `rewardAwards` reist im Räume-Sync mit (`buildSyncPayload` + der
// Antwort-Pfad in `use-inbox-listener.ts`); `awardRoomTaskCompletion` erhöht
// dabei die Space-Version, sonst verwirft das Versions-Gate beim Empfänger den
// Sync und die Punkte kämen nie an.

/** Sterne-Konvertierung: 10 Punkte = 1 Stern. */
export const POINTS_PER_STAR = 10;

export function pointsToStars(points: number | undefined): number {
  if (!points || points <= 0) return 0;
  return Math.floor(points / POINTS_PER_STAR);
}

/** YYYY-MM-DD aus Date in lokaler Zeit. */
function todayDayString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Differenz in ganzen Tagen zwischen zwei YYYY-MM-DD-Strings. */
function dayDiff(fromDay: string, toDay: string): number {
  const from = new Date(fromDay + 'T00:00:00').getTime();
  const to = new Date(toDay + 'T00:00:00').getTime();
  return Math.round((to - from) / 86_400_000);
}

/**
 * Ist das Belohnungs-Feature in diesem Raum aktiv — AUF DIESEM GERÄT?
 * Familien-Räume (`template === 'family'`), das eigene Gerät eines Kindes, und
 * das Gerät eines Verwalters, dessen Kind Mitglied ist. 3404: Wer ein Kind ist,
 * weiß nur das Kind selbst und sein Verwalter (`space-child-guardians.ts`) —
 * die frühere Haus-Markierung „Als Kind markieren" gibt es nicht mehr. Andere
 * Räume blenden die Belohnungs-UI komplett aus.
 */
export function isRewardActiveForSpace(spaceId: string): boolean {
  const space = loadSpace(spaceId);
  if (!space) return false;
  if (space.template === 'family') return true;
  if (isChildAccount()) return true;
  return (space.members ?? []).some((m) => !!m && typeof m.deviceId === 'string' && isMyChild(m.deviceId));
}

/**
 * 3404: Gets this member points from THIS device? Only the child itself (its own
 * device ticks its task off) and its guardian know that it is a child.
 */
function awardsPointsTo(member: SpaceMemberLite, assigneeId: string, myDeviceId: string): boolean {
  if (isChildAccount() && (member.deviceId === myDeviceId || memberHasDevice(member, myDeviceId))) return true;
  return isMyChild(member.deviceId) || isMyChild(assigneeId);
}

export interface RewardBalance {
  points: number;
  stars: number;
  streak: number;
  lastTaskDoneDay?: string;
}

/**
 * Serie aus den Erledigungstagen des Ledgers ableiten: Länge der lückenlosen
 * Tageskette, die bis heute oder gestern reicht.
 *
 * Ein Tag Karenz, damit die Serie nicht schon gebrochen wirkt, bevor heute die
 * erste Aufgabe erledigt ist; ab zwei Tagen Lücke ist sie 0. Gleiche Regel wie
 * die frühere Paarung aus `nextStreak` (Fortschreiben) und `effectiveStreak`
 * (Anzeige-Korrektur) — nur ohne gespeicherten Zähler, der beim Zusammenführen
 * zweier Geräte falsch werden könnte. Selbstheilend: kommt ein Award eines
 * anderen Geräts verspätet an und schliesst eine Lücke, wächst die Serie
 * rückwirkend korrekt.
 */
function deriveStreak(days: string[], today: string): number {
  // Tage in der Zukunft (abweichend gestellte Uhr) zählen nicht mit: sonst
  // bräche ein einzelner Zukunfts-Eintrag mit Lücke davor die ganze Kette.
  const sorted = [...new Set(days)].filter((d) => dayDiff(d, today) >= 0).sort();
  if (sorted.length === 0) return 0;
  const last = sorted[sorted.length - 1];
  if (dayDiff(last, today) > 1) return 0;
  let streak = 1;
  for (let i = sorted.length - 1; i > 0; i--) {
    if (dayDiff(sorted[i - 1], sorted[i]) !== 1) break;
    streak++;
  }
  return streak;
}

/**
 * Aktuelle Bilanz eines Mitglieds — null wenn das Mitglied nicht im Raum ist.
 *
 * Alles wird aus dem Ledger abgeleitet. Die Bestands-`points` und der
 * Bestands-`lastTaskDoneDay` zählen mit, solange sie nicht in den Ledger gehoben
 * sind (`liftLegacyBalance` beim nächsten Award) — sie sind strikt lokal und
 * verschwinden nicht durch einen Sync. Doppelt gezählt werden sie nicht: das
 * Heben löscht sie im selben Zug.
 *
 * Der Bestands-`streak` wird bewusst NICHT gelesen: eine Serie ist eine Kette
 * von Tagen, und die ist aus einem blossen Zähler ohne Tages-Historie nicht
 * rekonstruierbar. Sie wächst ab dem ersten Ledger-Award korrekt nach. Folgenlos,
 * weil ein Bestands-Streak vor dem Umbau ohnehin keinen eingehenden Sync
 * überlebte — es gibt praktisch keinen zu retten.
 */
export function getRewardBalance(spaceId: string, memberId: string): RewardBalance | null {
  const space = loadSpace(spaceId);
  if (!space) return null;
  const member = (space.members ?? []).find(m => memberHasDevice(m, memberId));
  if (!member) return null;
  const awards = Array.isArray(member.rewardAwards) ? member.rewardAwards : [];
  const today = todayDayString();

  // Defensiv wie der Merge (`sanitizeRewardAwards`): ein einzelner defekter
  // Eintrag darf die Bilanz nicht zerstören. Der Merge ist das Tor für fremde
  // Daten, aber die Ableitung ist die Stelle, die die Zahl liefert — ein
  // negativer oder unförmiger Wert zöge hier die ganze Summe ins Minus.
  const isSane = (a: RoomTaskAward | undefined): boolean =>
    !!a && typeof a.points === 'number' && Number.isFinite(a.points) && a.points > 0;
  const ledgerPoints = awards.reduce((sum, a) => (isSane(a) ? sum + a.points : sum), 0);
  const legacyPoints = typeof member.points === 'number' && Number.isFinite(member.points) && member.points > 0
    ? member.points
    : 0;
  const points = ledgerPoints + legacyPoints;

  const days = awards.filter(isSane).map((a) => a.day).filter((d): d is string => typeof d === 'string');
  if (typeof member.lastTaskDoneDay === 'string') days.push(member.lastTaskDoneDay);
  const lastTaskDoneDay = days.length > 0 ? days.reduce((a, b) => (a > b ? a : b)) : undefined;

  return {
    points,
    stars: pointsToStars(points),
    streak: deriveStreak(days, today),
    lastTaskDoneDay,
  };
}

/**
 * Aggregierte Bilanz eines Kindes über mehrere Räume — für die Eltern-Sicht
 * im Alltag-Tab (6.34d). Punkte werden summiert, Sterne aus der Gesamt-Summe
 * neu berechnet, Streak ist das Maximum über alle Räume (typischer Fall: ein
 * Kind in einem Familien-Raum — Max == Wert dieses Raums). Räume ohne
 * Mitglieds-Eintrag oder ohne Bilanz tragen `0` bei.
 */
export function aggregateRewardBalanceForChild(
  childId: string,
  spaceIds: string[],
): RewardBalance {
  let totalPoints = 0;
  let maxStreak = 0;
  let latestDay: string | undefined;
  for (const spaceId of spaceIds) {
    const b = getRewardBalance(spaceId, childId);
    if (!b) continue;
    totalPoints += b.points;
    if (b.streak > maxStreak) maxStreak = b.streak;
    if (b.lastTaskDoneDay && (!latestDay || b.lastTaskDoneDay > latestDay)) {
      latestDay = b.lastTaskDoneDay;
    }
  }
  return {
    points: totalPoints,
    stars: pointsToStars(totalPoints),
    streak: maxStreak,
    lastTaskDoneDay: latestDay,
  };
}

/**
 * Hebt eine Bestands-Bilanz verlustfrei in den Ledger.
 *
 * Was in `points`/`streak`/`lastTaskDoneDay` liegt, hat zwingend DIESES Gerät
 * vergeben — die Felder wurden nie synchronisiert. Darum trägt der Eintrag die
 * eigene Geräte-ID: hebt jedes Gerät seinen eigenen Rest, entstehen verschiedene
 * IDs, und die Vereinigung addiert sie korrekt, statt dass sie sich gegenseitig
 * überschreiben. Die Serie lässt sich mangels Tages-Historie nicht rekonstruieren
 * und beginnt am letzten Erledigungstag neu — praktisch ohne Folgen, weil eine
 * Bestands-Bilanz bisher ohnehin den nächsten eingehenden Sync nicht überlebte.
 */
function liftLegacyBalance(member: SpaceMemberLite & Record<string, unknown>, myDeviceId: string): RoomTaskAward[] {
  const awards = Array.isArray(member.rewardAwards) ? [...member.rewardAwards] : [];
  const legacyPoints = typeof member.points === 'number' ? member.points : 0;
  if (legacyPoints <= 0) return awards;
  const id = `legacy:${myDeviceId}`;
  if (awards.some((a) => a.id === id)) return awards;
  awards.push({
    id,
    points: legacyPoints,
    day: typeof member.lastTaskDoneDay === 'string' ? member.lastTaskDoneDay : todayDayString(),
  });
  return awards;
}

/**
 * Schreibt einen {@link RoomTaskAward} auf den `SpaceMember`-Eintrag in
 * `aregoland_spaces` — einen je Kind und Vorkommen. Nur Mitglieder, die dieses
 * Gerät als Kind kennt ({@link awardsPointsTo}: das eigene Kind-Konto oder ein
 * eigenes verknüpftes Kind), kriegen Punkte — alle anderen werden übersprungen
 * (keine Schatten-Bilanz).
 *
 * `occurrenceId` (aus `completeRoomTaskOccurrence`) ist der Dedup-Schlüssel:
 * ein bereits gebuchtes Vorkommen wird nicht erneut gutgeschrieben, auch wenn
 * es über ein anderes Gerät hereinkommt.
 *
 * Erhöht am Ende die Space-Version. Ohne diesen Schritt bliebe der Award zwar
 * lokal korrekt, aber das Versions-Gate beim Empfänger (`use-inbox-listener.ts`
 * → `SpaceVersionStore.shouldAccept`) verwürfe den Sync als „nicht neuer" und
 * die Punkte kämen nie an.
 *
 * Liefert die Liste der tatsächlich beschenkten Aregoland-IDs (für Toast-
 * Anzeige im Caller). Bei `rewardPoints <= 0` oder leerem `assigneeIds` ein
 * No-Op (gibt `[]` zurück, schreibt nichts).
 */
export function awardRoomTaskCompletion(
  spaceId: string,
  assigneeIds: string[],
  rewardPoints: number,
  occurrenceId: string,
): string[] {
  if (!Number.isFinite(rewardPoints) || rewardPoints <= 0) return [];
  if (!assigneeIds.length) return [];
  if (!occurrenceId) return [];
  if (!isRewardActiveForSpace(spaceId)) return [];
  // 3301 (H5c): my device in THIS Haus — a profile's Haus knows the profile.
  const myDeviceId = loadMyDeviceIdIn(spaceId);
  if (!myDeviceId) return [];

  let raw: unknown;
  try {
    raw = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const spaces = raw as Array<{
    id: string;
    members?: Array<SpaceMemberLite & Record<string, unknown>>;
  } & Record<string, unknown>>;

  const spaceIdx = spaces.findIndex((s) => s && s.id === spaceId);
  if (spaceIdx < 0) return [];
  const space = spaces[spaceIdx];
  const members = Array.isArray(space.members) ? [...space.members] : [];

  const today = todayDayString();
  const awarded: string[] = [];

  for (const assigneeId of assigneeIds) {
    // Sibling devices count as the member (same rule as `getRewardBalance`):
    // the primary id first, then any member whose device list holds the id.
    let idx = members.findIndex((m) => m && m.deviceId === assigneeId);
    if (idx < 0) idx = members.findIndex((m) => m && memberHasDevice(m, assigneeId));
    if (idx < 0) continue;
    const current = members[idx];
    if (!awardsPointsTo(current, assigneeId, myDeviceId)) continue;
    const awards = liftLegacyBalance(current, myDeviceId);
    // Vorkommen schon gebucht (Doppel-Klick, oder ein anderes Gerät hat den
    // Award bereits hergesynct) → nichts tun. Der Ledger bleibt idempotent.
    if (awards.some((a) => a.id === occurrenceId)) continue;
    awards.push({ id: occurrenceId, points: Math.floor(rewardPoints), day: today });
    members[idx] = {
      ...current,
      rewardAwards: awards,
      points: undefined,
      streak: undefined,
      lastTaskDoneDay: undefined,
    };
    awarded.push(assigneeId);
  }

  if (awarded.length === 0) return [];

  spaces[spaceIdx] = { ...space, members };
  // 1445: Nicht abgelegt heißt, die Gutschrift existiert nicht — dann darf sie
  // auch nicht gemeldet und nicht an die Mitglieder verteilt werden.
  if (!writeLocal(SPACES_KEY, JSON.stringify(spaces))) return [];
  // Space-Version erhöhen, sonst lehnt das Versions-Gate des Empfängers den
  // Sync mit den frischen Awards ab (siehe Funktions-Doku).
  const myRole = members.find(m => memberHasDevice(m, myDeviceId))?.role ?? 'member';
  SpaceVersionStore.increment(spaceId, myDeviceId, myRole);
  notifySpacesChanged();
  return awarded;
}
