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
 *
 * 4013b (N2, 3642s): the records, the receive rules, who may create and to
 * whom an upsert goes run in the core (`core/src/cards/house/room_tasks.rs`,
 * part `roles` of the start module). Here stay what only the web has: the
 * drawn ids, whether this is a child account and the series' next date
 * (`rrule.ts`, card 5), which the core asks — and the sending, the node's copy and the events. The
 * reward part below is still the web's (slice c, 4013c).
 */

import type {
  CalendarEvent,
  RoomTask,
  RoomTaskStatus,
  Task,
  TaskDependency,
  RoomTaskProofVisibility,
  RoomTaskAttachment,
  RoomTaskComment,
} from '@/app/types';
import { isChildAccount } from '@/app/lib/child-lock';
import { bindingFor } from '@/app/lib/identities/registry';
import { readIdentityKeys } from '@/app/lib/identities/keys';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { SpaceVersionStore } from '@/app/lib/gossip';
import { nextOccurrenceAfter } from '@/app/lib/rrule';
import { isMyChild } from '@/app/lib/space-child-guardians';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { isSpaceMemberDevice } from "@/app/lib/space-member-gate";
import { dropLocal, localKeyFamily, readLocal, writeLocal } from "@/app/lib/local-store";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { houseRoles, houseRolesAct, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";

// ── Storage-Keys ────────────────────────────────────────────────────────────

const TASK_PREFIX = 'aregoland_room_tasks_';
const COMMENT_PREFIX = 'aregoland_room_task_comments_';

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
  // 5202g: the choice (a bound profile with its keys here, else the page) is the core's — the same as the aggregation's.
  const bound = bindingFor('haus', spaceId)?.identityId ?? null;
  return read<string | null>('houseOwnId', {
    bound, active: activeSignalIdentityId(), boundDevice: bound ? readIdentityKeys(bound)?.deviceId ?? null : null, pageId: loadMyDeviceId(),
  });
}

export function loadMyDeviceId(): string | null {
  // 3906a: read raw by the core's account card (part `identity`).
  return queryCard<string | null>(CoreCard.Account, { identity: { q: 'deviceIdRaw' } });
}

// The three stores of a house's tasks; the core reads and writes them
// (`room_tasks.rs`). Declared here, where the door documents them.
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
void taskKeyOf;
void commentKeyOf;
void tombstoneKeyOf;

// ── The core's room tasks ───────────────────────────────────────────────────

/** What the core asks the web: card 5's series rule (the attachment check is the core's since 4013d). */
const RULES: HouseSyncRules = {
  nextOccurrence: (anchor: string, rrule: string, after: string) => nextOccurrenceAfter(anchor, rrule, after),
};

function wire(args: Record<string, unknown>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)]));
}

function read<T>(op: string, args: Record<string, unknown>): T {
  return houseRoles<T>(op, wire(args), RULES);
}

function act<T>(op: string, args: Record<string, unknown>): T {
  return houseRolesAct<T>(op, wire(args), RULES);
}

/**
 * Read through `readLocal`, the same door `saveRoomTasks` writes through: a
 * list the storage refused lies on the catch-up shelf and is only visible
 * there (P16). Reading `localStorage` directly would rebuild the next save
 * from the stale list and drop the shelved change.
 */
export function loadRoomTasks(spaceId: string): RoomTask[] {
  return read<RoomTask[]>('loadRoomTasks', { spaceId });
}

/** `false` = the list lies nowhere (neither stored nor on the shelf). */
export function saveRoomTasks(spaceId: string, tasks: RoomTask[]): boolean {
  return act<boolean>('saveRoomTasks', { spaceId, tasks });
}

export function getRoomTask(spaceId: string, taskId: string): RoomTask | undefined {
  return read<RoomTask | undefined>('getRoomTask', { spaceId, taskId });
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
  // 4894 (card 0.1.119): the visibility switch and what „Weitere Angaben" holds.
  visibleToAll?: boolean;
  reminders?: RoomTask['reminders'];
  priority?: number;
  color?: string;
  requiresApproval?: boolean;
  photos?: RoomTask['photos'];
  parentTaskId?: string;
}

/**
 * 4894 (card 0.1.119): the house tasks that remind me — mine to do and with
 * reminder rows —, each as the task the reminder plan reads (the core's
 * `roomTaskReminderItems`; ids `room~<house>~<task>`, beside the own tasks).
 */
export function houseReminderItems(spaceIds: readonly string[]): Task[] {
  return spaceIds.flatMap((spaceId) => read<Task[]>('roomTaskReminderItems', { spaceId, me: loadMyDeviceIdIn(spaceId) }));
}

/**
 * 4699z (card 0.1.121): the house appointments that remind me — I made it or
 * am one of its people, with reminder rows —, each as the appointment the
 * plan reads (`space-<house>-<post>`), and the ids whose plan entries go (the
 * core's `roomEventReminderItems`).
 */
export function houseEventReminderItems(spaceIds: readonly string[]): { remind: CalendarEvent[]; cancel: string[] } {
  const out = { remind: [] as CalendarEvent[], cancel: [] as string[] };
  for (const spaceId of spaceIds) {
    const r = read<{ remind: CalendarEvent[]; cancel: string[] }>('roomEventReminderItems', { spaceId, me: loadMyDeviceIdIn(spaceId) });
    out.remind.push(...r.remind);
    out.cancel.push(...r.cancel);
  }
  return out;
}

/**
 * 4894: the attachment container of a house task's photos — the `task`
 * scope's id for it (admission: `circle-core.ts` `taskAllowed`; the orphan
 * sweep in `cloud-backup-sources.ts` keeps it while the task is here).
 */
export function roomTaskPhotoContainer(spaceId: string, taskId: string): string {
  return read<string>('roomTaskPhotoContainer', { spaceId, taskId }); // 5202g: the core's
}

/** The house and task a photo container names, or `null`. */
export function parseRoomTaskPhotoContainer(id: string): { spaceId: string; taskId: string } | null {
  return read<{ spaceId: string; taskId: string } | null>('parseRoomTaskPhotoContainer', { id }); // 5202g: the core's
}

/**
 * Who may send a house task's photos (4894): its creator and whoever may edit
 * the house's tasks (founder, admins) — `createAllowed`'s rule without this
 * device's child flag, which says nothing about the sender.
 */
export function roomTaskPhotoSenders(spaceId: string, task: RoomTask): string[] {
  return read<string[]>('roomTaskPhotoSenders', { spaceId, task }); // 5202g: the creator and every member who may create tasks
}

/** Whom a house task goes to whole (4894): the fan-out's receivers without the stub ones. */
export function roomTaskFullRecipients(spaceId: string, task: RoomTask): string[] {
  return read<string[]>('roomTaskFullRecipients', { spaceId, task }); // 5202g: everyone not given the stub
}

// ── The own choices on a house task (4894, card 0.1.119; designer 4894s) ────
//
// Liste, Zeitblock and „Wartet auf …" of a house task are each viewer's own:
// they never travel with the RoomTask to the house or its members. They lie
// on this device, one map per house: task id → the three choices.

/** What this device keeps of its own for one house task. */
export interface RoomTaskOwn {
  listId?: string;
  timeBlockId?: string;
  dependsOn?: TaskDependency[];
}

const ownKeyOf = localKeyFamily('aregoland_room_task_own_', {
  stays: 'device',
  why: 'Liste, Zeitblock und „Wartet auf …“ einer Haus-Aufgabe sind die eigene Ordnung auf diesem Gerät; sie zeigen auf dessen Listen, Blöcke und Aufgaben, und weder das Haus noch seine Mitglieder sehen sie.',
});

/** Every own choice on the house's tasks (task id → choices); `{}` when none or unreadable. */
export function loadRoomTaskOwn(spaceId: string): Record<string, RoomTaskOwn> {
  try {
    const raw = readLocal(ownKeyOf(spaceId));
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, RoomTaskOwn>) : {};
  } catch {
    return {};
  }
}

/** Set (or with nothing in it, drop) the own choices on one house task. */
export function setRoomTaskOwn(spaceId: string, taskId: string, own: RoomTaskOwn): void {
  const all = loadRoomTaskOwn(spaceId);
  const kept: RoomTaskOwn = {
    ...(own.listId ? { listId: own.listId } : {}),
    ...(own.timeBlockId ? { timeBlockId: own.timeBlockId } : {}),
    ...(own.dependsOn?.length ? { dependsOn: own.dependsOn } : {}),
  };
  if (Object.keys(kept).length) all[taskId] = kept;
  else delete all[taskId];
  if (Object.keys(all).length) writeLocal(ownKeyOf(spaceId), JSON.stringify(all));
  else dropLocal(ownKeyOf(spaceId));
}

export function addRoomTask(spaceId: string, input: RoomTaskInput): RoomTask {
  return act<RoomTask>('addRoomTask', { spaceId, input, id: crypto.randomUUID() });
}

/**
 * Stabile ID des Vorkommens, das gerade erledigt wird — der Dedup-Schlüssel des
 * Belohnungs-Ledgers (`RoomTaskAward`). Bei einer Serie identifiziert erst
 * `dueDate` das einzelne Vorkommen, bei einer einfachen Aufgabe reicht die `id`.
 * Muss VOR dem Vorrücken gebildet werden.
 */
export function roomTaskOccurrenceId(task: RoomTask): string {
  return read<string>('roomTaskOccurrenceId', { task });
}

/**
 * 1172b — Erledigen eines Vorkommens: eine Serie rückt auf das nächste
 * Vorkommen (`advanced: true`, Status `open`, Nachweis verworfen — den
 * S3-Cleanup macht der Caller), sonst `status === 'done'`. `awarded` sagt, ob
 * dieses Vorkommen Punkte vergibt (bei einer einfachen Aufgabe nur beim ersten
 * `done`); `occurrenceId` benennt das SOEBEN erledigte Vorkommen.
 */
export function completeRoomTaskOccurrence(
  spaceId: string,
  taskId: string,
): { task: RoomTask; advanced: boolean; awarded: boolean; occurrenceId: string } | undefined {
  return act('completeRoomTaskOccurrence', { spaceId, taskId });
}

export type RoomTaskPatch = Partial<Omit<RoomTask, 'id' | 'spaceId' | 'createdBy' | 'createdAt'>>;

/**
 * A caller's patch as its members, an `undefined` one marked (`null` text):
 * the web spread it, and `{recurrence: undefined}` cleared the series.
 */
export function patchWire(patch: unknown): unknown {
  if (patch === null || typeof patch !== 'object') return patch;
  return { entries: Object.entries(patch).map(([k, v]) => [k, v === undefined ? null : (JSON.stringify(v) ?? null)]) };
}

export function updateRoomTask(
  spaceId: string,
  taskId: string,
  patch: RoomTaskPatch,
): RoomTask | undefined {
  return act<RoomTask | undefined>('updateRoomTask', { spaceId, taskId, patch: patchWire(patch) });
}

/**
 * Delete a task and its comments, and leave a tombstone. Without it a late
 * upsert or comment from a peer that has not seen the deletion yet would
 * re-create the task on this device only (1:1 fan-out has no order across
 * peers), and the house would diverge for good.
 */
export function removeRoomTask(spaceId: string, taskId: string, deletedAt?: string): void {
  act<void>('removeRoomTask', { spaceId, taskId, deletedAt });
}

/** Was this task deleted in this house (on this device's knowledge)? Deletion wins over any later edit. */
export function isRoomTaskTombstoned(spaceId: string, taskId: string): boolean {
  return read<boolean>('isRoomTaskTombstoned', { spaceId, taskId });
}

// ── Receive rules (who may change what) ─────────────────────────────────────
//
// The sender comes from the pair room (`room-task-pending.ts`), never from the
// packet, and is already known to be a member. The rules (in the core) decide
// what that member may do with a task — the UI gates (`createAllowed`) are only
// a switch on an honest client, the receiver is the bolt (S12):
//   * new task: founder/admin only;
//   * existing task: founder/admin or the creator may change it (only
//     founder/admin may change `rewardPoints`); an assignee may change only
//     `status`, `proofAttachment`, `updatedAt`, `rewardedAt` and move `dueDate`
//     forward on a recurring task (completing an occurrence); nobody else;
//   * `id`, `spaceId`, `createdBy`, `createdAt` never change;
//   * remove: founder/admin or the creator; deletion wins (tombstone);
//   * comment: the author must be the sender, the task must exist.

/**
 * Receive path for `room_task_upsert`: shape check, sender rights, tombstone,
 * then LWW. Returns whether this device took the change.
 */
export function applyIncomingRoomTask(spaceId: string, raw: unknown, senderId: string): boolean {
  // 4894: with my device in the house, a task shut to me does not stay here.
  return act<boolean>('applyIncomingRoomTask', { spaceId, raw, senderId, me: loadMyDeviceIdIn(spaceId) });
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
  return act<boolean>('applyIncomingRoomTaskRemove', { spaceId, taskId, removedAt, senderId });
}

// ── RoomTaskComment CRUD ────────────────────────────────────────────────────

export function loadRoomTaskComments(spaceId: string): RoomTaskComment[] {
  return read<RoomTaskComment[]>('loadRoomTaskComments', { spaceId });
}

/** `false` = the list lies nowhere (neither stored nor on the shelf). */
export function saveRoomTaskComments(spaceId: string, comments: RoomTaskComment[]): boolean {
  return act<boolean>('saveRoomTaskComments', { spaceId, comments });
}

export interface RoomTaskCommentInput {
  roomTaskId: string;
  authorId: string;
  text: string;
  attachmentId?: string;
}

export function addRoomTaskComment(spaceId: string, input: RoomTaskCommentInput): RoomTaskComment {
  return act<RoomTaskComment>('addRoomTaskComment', { spaceId, input, id: crypto.randomUUID() });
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
  return act<boolean>('applyIncomingRoomTaskComment', { spaceId, raw, senderId });
}

// ── Rollen-Check: createAllowed ─────────────────────────────────────────────

/**
 * Darf `userId` in `spaceId` Aufgaben erstellen? `founder` (jedes Gründer-Gerät)
 * und `admin` dürfen, sonst niemand; Kind-Konten (`isChildAccount()`) nie —
 * sie führen nur aus.
 */
export function createAllowed(spaceId: string, userId: string): boolean {
  return read<boolean>('createAllowed', { spaceId, userId, child: isChildAccount() });
}

/**
 * Ist `userId` Mitglied (oder Gründer) von `spaceId`?
 *
 * 1262: Die Antwort liegt in `space-member-gate.ts` — der einen Stelle, die
 * diese Frage für ALLE Empfangswege beantwortet (Kanal-Nachricht,
 * Raum-Aufgabe, alles Künftige); seit 4010d im Kern (`gate.rs`). Hier steht nur
 * der Name, unter dem der Aufgaben-Teil sie kennt.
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
  return read<string[]>('loadRoomMemberIds', { spaceId });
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
 * verteilt werden als nötig. Wer was bekommt, sagt der Kern; das Senden
 * bleibt hier.
 */
export function fanOutRoomTaskUpsert(spaceId: string, task: RoomTask): void {
  // 3510ef: the full task to the house's node too, which keeps it for members
  // who are away (node-room-tasks.ts); it strips the proof per recipient itself.
  void import('@/app/lib/node-room-tasks').then((m) => m.handRoomTaskToNodes(spaceId, { op: 'upsert', task })).catch(() => {});
  const sends = read<Array<{ to: string[]; strip: boolean; hide?: boolean }>>('roomTaskFanOut', { spaceId, task });
  for (const send of sends) {
    // 4894: shut to them — a stub without its words, only so their device
    // drops the copy it may hold (the core's receive rule).
    // 5202g: what each send carries (a stub, the task without its proof, the task) is the core's.
    const sent = send.hide || send.strip ? read<RoomTask>('roomTaskSentCopy', { task, hide: !!send.hide, strip: send.strip }) : task;
    window.dispatchEvent(
      new CustomEvent('aregoland-send-room-task-upsert', {
        detail: {
          msg: { _t: 'room_task_upsert', spaceId, task: sent },
          recipientDeviceIds: send.to,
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
// und nirgends als Zähler fortgeschrieben (zwei Geräte, die gleichzeitig
// buchen, verlören sonst eine Gutschrift; die Vereinigung über die
// Vorkommens-`id` in `mergeSpaceMembers` ist verlustfrei).
//
// Sync: `rewardAwards` reist im Räume-Sync mit (`buildSyncPayload` + der
// Antwort-Pfad in `use-inbox-listener.ts`); `awardRoomTaskCompletion` erhöht
// dabei die Space-Version, sonst verwirft das Versions-Gate beim Empfänger den
// Sync und die Punkte kämen nie an.
//
// 4013c (N2, 3642s): the rules run in the core (`core/src/cards/house/
// room_rewards.rs`); here stay what only the web knows — whether this is a
// child account, which children are mine (`isMyChild`), my device in the
// house, today and a day's start in local time — and the house version and
// the event after a booking.

// Sterne-Konvertierung (10 Punkte = 1 Stern): the core's (`pointsToStars`); its
// unused copy here went with 5202g.

export function pointsToStars(points: number | undefined): number {
  return read<number>('pointsToStars', { points });
}

/** YYYY-MM-DD aus Date in lokaler Zeit. */
function todayDayString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** What the reward rules ask the web: my children and a day's local start. */
const REWARD_RULES: HouseSyncRules = {
  isMyChild: (id: string) => isMyChild(id),
  // `null` = NaN (it does not cross as JSON).
  dayMs: (day: string) => {
    const ms = new Date(`${day}T00:00:00`).getTime();
    return Number.isNaN(ms) ? null : ms;
  },
};

/**
 * Ist das Belohnungs-Feature in diesem Raum aktiv — AUF DIESEM GERÄT?
 * Familien-Räume (`template === 'family'`), das eigene Gerät eines Kindes, und
 * das Gerät eines Verwalters, dessen Kind Mitglied ist. 3404: Wer ein Kind ist,
 * weiß nur das Kind selbst und sein Verwalter (`space-child-guardians.ts`).
 * Andere Räume blenden die Belohnungs-UI komplett aus.
 */
export function isRewardActiveForSpace(spaceId: string): boolean {
  return houseRoles<boolean>('isRewardActiveForSpace', wire({ spaceId, child: isChildAccount() }), REWARD_RULES);
}

export interface RewardBalance {
  points: number;
  stars: number;
  streak: number;
  lastTaskDoneDay?: string;
}

/**
 * Aktuelle Bilanz eines Mitglieds — null wenn das Mitglied nicht im Raum ist.
 * Alles wird aus dem Ledger abgeleitet; eine Bestands-Bilanz (`points`,
 * `lastTaskDoneDay`) zählt mit, bis die nächste Buchung sie in den Ledger hebt.
 * Die Serie ist die lückenlose Tageskette bis heute oder gestern.
 */
export function getRewardBalance(spaceId: string, memberId: string): RewardBalance | null {
  return houseRoles<RewardBalance | null>('getRewardBalance', wire({ spaceId, memberId, today: todayDayString() }), REWARD_RULES);
}

/**
 * Aggregierte Bilanz eines Kindes über mehrere Räume — für die Eltern-Sicht
 * im Alltag-Tab (6.34d). Punkte werden summiert, Sterne aus der Gesamt-Summe
 * neu berechnet, Streak ist das Maximum über alle Räume.
 */
export function aggregateRewardBalanceForChild(
  childId: string,
  spaceIds: string[],
): RewardBalance {
  return houseRoles<RewardBalance>('aggregateRewardBalanceForChild', wire({ childId, spaceIds, today: todayDayString() }), REWARD_RULES);
}

/**
 * Schreibt einen `RoomTaskAward` auf den `SpaceMember`-Eintrag in
 * `aregoland_spaces` — einen je Kind und Vorkommen. Nur Mitglieder, die dieses
 * Gerät als Kind kennt (das eigene Kind-Konto oder ein eigenes verknüpftes
 * Kind), kriegen Punkte. `occurrenceId` (aus `completeRoomTaskOccurrence`) ist
 * der Dedup-Schlüssel.
 *
 * Erhöht danach die Space-Version — ohne sie verwürfe das Versions-Gate beim
 * Empfänger (`SpaceVersionStore.shouldAccept`) den Sync und die Punkte kämen
 * nie an.
 *
 * Liefert die Liste der tatsächlich beschenkten Aregoland-IDs (für Toast-
 * Anzeige im Caller); `[]`, wenn nichts gebucht (oder nicht abgelegt) wurde.
 */
export function awardRoomTaskCompletion(
  spaceId: string,
  assigneeIds: string[],
  rewardPoints: number,
  occurrenceId: string,
): string[] {
  // 3301 (H5c): my device in THIS Haus — a profile's Haus knows the profile.
  const me = loadMyDeviceIdIn(spaceId);
  const out = houseRolesAct<{ awarded: string[]; role?: string }>('awardRoomTaskCompletion', wire({
    spaceId, assigneeIds, rewardPoints, occurrenceId, me, child: isChildAccount(), today: todayDayString(),
  }), REWARD_RULES);
  if (out.awarded.length === 0 || !me) return [];
  // Space-Version erhöhen, sonst lehnt das Versions-Gate des Empfängers den
  // Sync mit den frischen Awards ab (siehe Funktions-Doku).
  SpaceVersionStore.increment(spaceId, me, out.role ?? 'member');
  notifySpacesChanged();
  return out.awarded;
}
