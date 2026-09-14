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
import { SpaceVersionStore } from '@/app/lib/gossip';
import { nextOccurrenceAfter } from '@/app/lib/rrule';
import {
  getKindEntriesInRoom,
  isProtectedChildInRoom,
} from '@/app/lib/menschen-kind-schutz';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { memberHasDevice, SPACES_KEY } from "@/app/lib/spaces-domain";
import { isSpaceMemberDevice } from "@/app/lib/space-member-gate";
import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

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
  writeLocal(taskKey(spaceId), JSON.stringify(tasks));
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
  writeLocal(commentKey(spaceId), JSON.stringify(comments));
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
  const me = (space.members ?? []).find(m => memberHasDevice(m, userId));
  if (!me) return false;
  return me.role === 'founder' || me.role === 'admin';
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
 * `aregoland_spaces` — einen je Kind und Vorkommen. Nur Mitglieder, die per
 * {@link isProtectedChildInRoom} im Raum als Kind markiert sind, kriegen
 * Punkte — Nicht-Kind-Mitglieder werden übersprungen (keine Schatten-Bilanz).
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
  const myDeviceId = loadMyDeviceId();
  if (!myDeviceId) return [];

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
    const idx = members.findIndex((m) => m && m.deviceId === assigneeId);
    if (idx < 0) continue;
    const current = members[idx];
    // Server-Flag `is_child` aus dem synchronisierten Mitglieds-Eintrag mitgeben.
    // Die lokale 'aregoland_child_in_space'-Markierung wird nur auf dem
    // Verwalter-Gerät gesetzt und nicht synchronisiert — ohne dieses Flag
    // schlägt der Award auf dem Kind-Gerät fehl (211b).
    const memberIsChild = current.is_child === true;
    if (!isProtectedChildInRoom(spaceId, assigneeId, memberIsChild)) continue;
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
