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
} from '@/app/types';
import { isChildAccount } from '@/app/lib/child-lock';
import { nextOccurrenceAfter } from '@/app/lib/rrule';
import {
  getKindEntriesInRoom,
  isProtectedChildInRoom,
} from '@/app/lib/menschen-kind-schutz';
import { notifySpacesChanged } from '@/app/lib/spaces-events';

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
  // 1172c: Belohnungs-Bilanz pro Kind. Werden in `awardRoomTaskCompletion`
  // gepflegt — Nicht-Kind-Mitglieder lassen die Felder undefined.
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
 * 1172b — Erledigen einer wiederkehrenden RoomTask: rückt `dueDate` auf das
 * nächste Vorkommen (`nextOccurrenceAfter`), setzt Status zurück auf `open`,
 * verwirft den Nachweis-Anhang (S3-Cleanup macht der Caller) und liefert die
 * neue Task. Ohne `recurrence` oder ohne nächstes Vorkommen läuft die Funktion
 * auf `status === 'done'` (Standard-Erledigt-Pfad).
 *
 * Liefert `{ task, advanced }`: `advanced === true` heisst „neues dueDate
 * gesetzt, Serie läuft weiter", `false` heisst „Serie ausgelaufen oder keine
 * Wiederholung" — in dem Fall ist Status `done`.
 */
export function completeRoomTaskOccurrence(
  spaceId: string,
  taskId: string,
): { task: RoomTask; advanced: boolean; awarded: boolean } | undefined {
  const all = loadRoomTasks(spaceId);
  const idx = all.findIndex((t) => t.id === taskId);
  if (idx < 0) return undefined;
  const current = all[idx];
  const now = new Date().toISOString();
  const hasReward = (current.rewardPoints ?? 0) > 0;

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
      return { task: advanced, advanced: true, awarded: hasReward };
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
  return { task: done, advanced: false, awarded };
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

export function removeRoomTask(spaceId: string, taskId: string): void {
  const remainingTasks = loadRoomTasks(spaceId).filter((t) => t.id !== taskId);
  saveRoomTasks(spaceId, remainingTasks);
  const remainingComments = loadRoomTaskComments(spaceId).filter((c) => c.roomTaskId !== taskId);
  saveRoomTaskComments(spaceId, remainingComments);
}

/**
 * Stabile Serialisierung mit sortierten Schlüsseln — unabhängig von der
 * Schlüssel-Reihenfolge (lokal gebautes vs. vom Draht geparstes Objekt liefern
 * denselben String). Nur für den LWW-Gleichstands-Tiebreak in `upsertRoomTask`.
 */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

/**
 * Empfangs-Pfad: einkommende RoomTask aus dem Räume-Sync per LWW (`updatedAt`)
 * in den lokalen Topf mergen. Wenn lokal neuer → ignorieren.
 *
 * Bei exakt gleichem `updatedAt` (gleiche Millisekunde, zwei parallele Editoren)
 * entscheidet ein deterministischer Tiebreak über die kanonische Serialisierung:
 * die lexikografisch größere Version gewinnt. So konvergieren alle Peers auf
 * dieselbe Version — egal in welcher Reihenfolge die Pakete ankommen.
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
  const incomingUpdatedAt = incoming.updatedAt ?? '';
  const localUpdatedAt = local.updatedAt ?? '';
  if (incomingUpdatedAt < localUpdatedAt) return local;
  if (incomingUpdatedAt === localUpdatedAt && canonicalJson(incoming) <= canonicalJson(local)) {
    return local;
  }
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
 * Empfangs-Härtung (205b/Befund 3): Ist `userId` Mitglied (oder Gründer) von
 * `spaceId`? Der Empfangspfad nimmt eingehende Raum-Aufgaben/Kommentare nur an,
 * wenn ich selbst Mitglied des angegebenen Raums bin — sonst könnte jeder
 * 1:1-Kontakt gefälschte Aufgaben für fremde Räume in meine Sicht einschleusen.
 * Da Mitgliedschaft lokales Beitreten voraussetzt (Raum liegt dann lokal vor),
 * passieren legitime Aufgaben die Prüfung; unbekannte/fremde Räume werden
 * abgewiesen.
 */
export function isRoomMember(spaceId: string, userId: string): boolean {
  const space = loadSpace(spaceId);
  if (!space) return false;
  if (space.founderId === userId) return true;
  return (space.members ?? []).some((m) => m.aregolandId === userId);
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
  const allMembers = loadRoomMemberIds(spaceId);
  const restricted =
    !!task.proofAttachment && task.proofVisibility === 'requester_and_assignee';

  if (!restricted) {
    window.dispatchEvent(
      new CustomEvent('aregoland-send-room-task-upsert', {
        detail: {
          msg: { _t: 'room_task_upsert', spaceId, task },
          recipientAregolandIds: allMembers,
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
          recipientAregolandIds: allowedList,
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
          recipientAregolandIds: restList,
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
// Storage: Direkt auf dem `SpaceMember`-Eintrag in `aregoland_spaces`
// (Felder `points`, `streak`, `lastTaskDoneDay`) — fließt damit ohne
// Sonder-Sync automatisch durch den bestehenden Räume-Sync mit.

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
 * Ist das Belohnungs-Feature in diesem Raum aktiv? Sichtbarkeits-Heuristik:
 * Familien-Räume (`template === 'family'`) ODER Räume mit mindestens einem
 * per {@link registerKindInRoom} markierten Kind. Andere Räume blenden die
 * Belohnungs-UI komplett aus.
 */
export function isRewardActiveForSpace(spaceId: string): boolean {
  const space = loadSpace(spaceId);
  if (!space) return false;
  if (space.template === 'family') return true;
  return getKindEntriesInRoom(spaceId).length > 0;
}

export interface RewardBalance {
  points: number;
  stars: number;
  streak: number;
  lastTaskDoneDay?: string;
}

/**
 * Tagesgenauer Streak-Wert beim Lesen: liegt der letzte Erledigungstag mehr
 * als einen Tag zurück, ist die Serie effektiv gebrochen und die UI zeigt 0.
 * Der Storage wird nicht angefasst — sobald das Kind die nächste Aufgabe
 * erledigt, setzt `nextStreak` den Wert ohnehin neu (mit derselben Lücke-
 * Regel). Damit erfüllt die Display-Schicht den Spec-Punkt „Counter wird
 * täglich geprüft (bei Tageswechsel oder beim Erledigen)" ohne Cron.
 */
function effectiveStreak(rawStreak: number, lastDay: string | undefined, today: string): number {
  if (!rawStreak || rawStreak <= 0) return 0;
  if (!lastDay) return 0;
  const diff = dayDiff(lastDay, today);
  if (diff > 1) return 0;
  return rawStreak;
}

/** Aktuelle Bilanz eines Mitglieds — null wenn das Mitglied nicht im Raum ist. */
export function getRewardBalance(spaceId: string, memberId: string): RewardBalance | null {
  const space = loadSpace(spaceId);
  if (!space) return null;
  const member = (space.members ?? []).find((m) => m.aregolandId === memberId);
  if (!member) return null;
  const points = member.points ?? 0;
  return {
    points,
    stars: pointsToStars(points),
    streak: effectiveStreak(member.streak ?? 0, member.lastTaskDoneDay, todayDayString()),
    lastTaskDoneDay: member.lastTaskDoneDay,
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
 * Streak-Update nach Tages-Regel:
 * - Selbe Kalendertag wie `lastTaskDoneDay` → Streak bleibt (heute wurde
 *   bereits gezählt).
 * - Genau ein Tag Lücke → Streak +1.
 * - Mehr als ein Tag Lücke ODER kein `lastTaskDoneDay` → Streak = 1 (neu).
 */
function nextStreak(prev: number | undefined, lastDay: string | undefined, today: string): number {
  if (!lastDay) return 1;
  const diff = dayDiff(lastDay, today);
  if (diff <= 0) return prev && prev > 0 ? prev : 1;
  if (diff === 1) return (prev ?? 0) + 1;
  return 1;
}

/**
 * Schreibt `points`/`streak`/`lastTaskDoneDay` auf den `SpaceMember`-Eintrag
 * in `aregoland_spaces`. Nur Mitglieder, die per
 * {@link isProtectedChildInRoom} im Raum als Kind markiert sind, kriegen
 * Punkte — Nicht-Kind-Mitglieder werden übersprungen (keine Schatten-Bilanz).
 *
 * Liefert die Liste der tatsächlich beschenkten Aregoland-IDs (für Toast-
 * Anzeige im Caller). Bei `rewardPoints <= 0` oder leerem `assigneeIds` ein
 * No-Op (gibt `[]` zurück, schreibt nichts).
 */
export function awardRoomTaskCompletion(
  spaceId: string,
  assigneeIds: string[],
  rewardPoints: number,
): string[] {
  if (!Number.isFinite(rewardPoints) || rewardPoints <= 0) return [];
  if (!assigneeIds.length) return [];
  if (!isRewardActiveForSpace(spaceId)) return [];

  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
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
    const idx = members.findIndex((m) => m && m.aregolandId === assigneeId);
    if (idx < 0) continue;
    const current = members[idx];
    // Server-Flag `is_child` aus dem synchronisierten Mitglieds-Eintrag mitgeben.
    // Die lokale 'aregoland_child_in_space'-Markierung wird nur auf dem
    // Verwalter-Gerät gesetzt und nicht synchronisiert — ohne dieses Flag
    // schlägt der Award auf dem Kind-Gerät fehl (211b).
    const memberIsChild = current.is_child === true;
    if (!isProtectedChildInRoom(spaceId, assigneeId, memberIsChild)) continue;
    const prevPoints = typeof current.points === 'number' ? current.points : 0;
    const prevStreak = typeof current.streak === 'number' ? current.streak : 0;
    const prevDay = typeof current.lastTaskDoneDay === 'string' ? current.lastTaskDoneDay : undefined;
    members[idx] = {
      ...current,
      points: prevPoints + Math.floor(rewardPoints),
      streak: nextStreak(prevStreak, prevDay, today),
      lastTaskDoneDay: today,
    };
    awarded.push(assigneeId);
  }

  if (awarded.length === 0) return [];

  spaces[spaceIdx] = { ...space, members };
  try {
    localStorage.setItem(SPACES_KEY, JSON.stringify(spaces));
  } catch {
    return [];
  }
  notifySpacesChanged();
  return awarded;
}
