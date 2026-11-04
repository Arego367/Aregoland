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
 * drawn ids, whether this is a child account, the attachment check
 * (`room-task-attachments.ts`) and the series' next date (`rrule.ts`, card 5),
 * which the core asks — and the sending, the node's copy and the events. The
 * reward part below is still the web's (slice c, 4013c).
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
import { memberHasDevice, SPACES_KEY } from "@/app/lib/spaces-domain";
import { isSpaceMemberDevice } from "@/app/lib/space-member-gate";
import { writeLocal, readLocal, localKeyFamily } from "@/app/lib/local-store";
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
  const bound = bindingFor('haus', spaceId);
  if (bound && bound.identityId !== activeSignalIdentityId()) {
    const dev = readIdentityKeys(bound.identityId)?.deviceId;
    if (dev) return dev;
  }
  return loadMyDeviceId();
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

// ── Raum-Lookup (für den Belohnungs-Teil) ───────────────────────────────────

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

// ── The core's room tasks ───────────────────────────────────────────────────

/** What the core asks the web: the attachment check (slice d) and card 5's series rule. */
const RULES: HouseSyncRules = {
  // The record crosses as JSON text: its member order is the web's.
  attachment: (raw: unknown, spaceId: string) => {
    const ok = sanitizeIncomingRoomTaskAttachment(raw, spaceId);
    return ok ? JSON.stringify(ok) : null;
  },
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
}

export function addRoomTask(spaceId: string, input: RoomTaskInput): RoomTask {
  return act<RoomTask>('addRoomTask', { spaceId, input, id: crypto.randomUUID() });
}

/**
 * Stabile ID des Vorkommens, das gerade erledigt wird — der Dedup-Schlüssel des
 * Belohnungs-Ledgers ({@link RoomTaskAward}). Bei einer Serie identifiziert erst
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
function patchWire(patch: unknown): unknown {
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
  return act<boolean>('applyIncomingRoomTask', { spaceId, raw, senderId });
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
  const sends = read<Array<{ to: string[]; strip: boolean }>>('roomTaskFanOut', { spaceId, task });
  for (const send of sends) {
    const sent: RoomTask = send.strip ? { ...task, proofAttachment: undefined } : task;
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
