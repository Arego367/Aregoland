/**
 * Tasks & TaskLists — localStorage-Storage für persönliche Aufgaben und Tages-Listen
 * (Tag-Modul Sub a, Aufgabe 1086a).
 *
 * Storage-Modell:
 * - `aregoland_tasks` — flache Liste aller Tasks (`Task[]`). Jeder Task kann optional
 *   per `listId` einer TaskList zugeordnet sein; ohne `listId` ist der Task freistehend.
 * - `aregoland_task_lists` — Metadaten der TaskLists (`{id, title, createdAt}[]`).
 *   Items werden NICHT redundant gespeichert — beim Laden via `loadTaskLists()` aus
 *   `aregoland_tasks` zusammengeführt (Wahrheit ist die flache Tasks-Liste).
 *
 * Tagesfilter: diese Datei mutiert kein Datum. Welche Aufgaben ein Tag zeigt,
 * entscheidet die Anzeige selbst (`DayView` `dayTaskItems`, Widget
 * `day-widget.ts` `tasksForDay`): einmalige offene/abgelaufen-gesnoozte Aufgaben
 * rollen HEUTE mit, wiederkehrende zeigen nur das Vorkommen genau dieses Tages
 * (kein Roll-Over alter Vorkommen, Forgejo #63). Der frühere Gesamt-Filter
 * `getOpenTasksForToday()` ist mit 2944 entfallen (kein Aufrufer mehr).
 *
 * Snooze: `snoozeTask(id, until)` setzt `status: snoozed` + `snoozedUntil`. Ist der
 * Snooze-Zeitpunkt verstrichen, zeigt der Tagesfilter die Aufgabe wieder als offen
 * (lazy reactivation, keine Datenmutation).
 *
 * Recurrence (Tag-Modul Sub c, 1108c): Tasks mit `recurrence` (RRULE) werden pro
 * Vorkommen expandiert (`expandTaskOccurrences()`). Der Done-/Snooze-State pro
 * Vorkommen lebt im Master via `completedDates` und `snoozedDates`. Mutationen mit
 * einer Vorkommen-ID (`masterId@YYYY-MM-DD`) werden in diese Maps übersetzt — der
 * UI-Layer arbeitet weiter mit „flachen" Task-IDs.
 *
 * Multi-Device-Sync (Tag-Modul Sub d, 1086d): Jede Mutation stempelt `updatedAt`
 * und broadcastet via `tasks-sync.ts` an verknüpfte Geräte. Seit 2944 merged der
 * Empfänger nach Teilen (`mergeTaskReplicas`): Inhalt per Last-Write-Wins, die
 * Vorkommen-Maps pro Datum (`occStamps`), Mitglieder pro Eintrag.
 *
 * Sub-Aufgaben + Trigger-Engine (1155a): Tasks können einen `parentTaskId` haben
 * (max 1 Ebene — Validation im CRUD) und/oder eine `dependsOn`-Schwelle gegen eine
 * Quelle. `isTaskVisible` wertet die Schwelle aus, `resolveCascadeUp` zieht den
 * Parent-Status nach, sobald alle Subs erledigt sind. Multi-Tap-Counter: das
 * Format von `completedDates` ist Map `{ [date]: count }`; jeder Tap inkrementiert
 * den Eintrag, Long-Press / Unmark dekrementiert (Eintrag verschwindet bei 0).
 * Bestand `string[]` aus 1108c wird in `loadTasks()` lazy migriert.
 *
 * 3897b: the store, the occurrence maps, the status moves with their cascades
 * and every rule of the views (triggers, visibility, priority, completions)
 * run in the core (card 5, `core/src/cards/day/tasks.rs`); the functions of
 * that part are adapters, replaying in order what happens around the store.
 * Since 3897q the shared task's members and approvals run there too
 * (`members.rs`); the received invitations below still run here and read and
 * write through the same adapters (3897r). `ownDeviceIds()` stays here (card
 * 2's identity, the linked devices, the profiles registry — the group call's
 * ring gate reads it at start) and is handed in; `isInvitedTask` is a one-line
 * twin of the core's rule, asked per task in the views.
 */

import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import type { TaskCancelMark } from "@/app/types";
export { CANCEL_MARK_ONE_OFF } from "@/app/lib/task-cancel";
import type {
  Task,
  TaskDependency,
  TaskList,
  RevokeOrigin,
  TaskApprovalReport,
  TaskInvitedMember,
  TaskListInvitedMember,
  TaskOccurrenceMark,
  TaskStatus,
  CalendarEvent,
} from "@/app/types";
import { actDay, askDay } from "@/app/lib/day-core";
import { toDateStr } from "@/app/lib/calendar-grid";
import { logDiag } from "@/app/lib/diagnostics";
import {
  broadcastTaskUpsert,
  broadcastTaskRemove,
  broadcastTaskListUpsert,
  broadcastTaskListRemove,
  POT_TASK,
  POT_TASK_LIST,
  TASKS_KEY,
  TASK_LISTS_KEY,
  mergeOccurrenceMarks,
} from "@/app/lib/tasks-sync";
import {
  isResurrection,
  tombstonedAt,
  clearTombstone,
  markTombstone,
} from "@/app/lib/device-sync-tombstones";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { listIdentities } from "@/app/lib/identities/registry";
import { arrivedAsOf, type ArrivedItem } from "@/app/lib/identities/item-identity";
import { loadIdentity } from "@/app/auth/identity";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import type {
  TaskInviteRevokeMessage,
  TaskListInviteRevokeMessage,
  TaskInviteDeclineMessage,
} from "@/app/lib/p2p-manager";
import {
  scheduleTaskNudge,
  cancelTaskNudge,
  scheduleTaskReminder,
  cancelTaskReminder,
} from "@/app/lib/reminder-scheduler";
import { firePushTrigger } from "@/app/lib/push-triggers";
import i18n from "@/i18n/i18n";
import { deleteAttachmentsForGroup } from "@/app/lib/group-attachments";
import { noteWithdrawalEcho } from "@/app/lib/withdrawal-echo";
// The proof that two ids are one person. `task-invitations.ts` imports from
// here in turn — the cycle is not new (this file already reaches it over
// `calendar-events-store.ts`) and it carries: nothing below runs at load time,
// only inside functions.
import { isSenderAccountProven } from "@/app/lib/task-invitations";

// Handed on as bindings, not copied at load: `tasks-sync.ts` sits in this
// file's import cycle, and loaded first it is not evaluated yet here (3421).
export { TASKS_KEY, TASK_LISTS_KEY };

/** Trennzeichen zwischen Master-ID und Vorkommen-Datum in virtuellen IDs. */
export const TASK_OCCURRENCE_SEP = "@";

/** Persistiert wird die TaskList ohne `items` — items sind beim Laden derived. */
type StoredTaskList = Omit<TaskList, "items">;

/** Today as the LOCAL calendar date (YYYY-MM-DD). Until 2944 this was the UTC
 *  date — between midnight and 01:00/02:00 in Berlin a tick on a series without
 *  an occurrence id landed on yesterday. */
function todayIso(): string {
  return localTodayIso();
}

function nowIso(): string {
  return new Date().toISOString();
}

function notifyTasksChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-tasks-changed"));
  }
}

function notifyTaskListsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-task-lists-changed"));
  }
}

/**
 * Stellt Push-Nudge (1086c) und echten Reminder (1108c) für einen Task neu auf.
 * Wird nach jeder lokalen Mutation aufgerufen — schluckt Promise-Fehler, damit
 * fehlende SW-Registrierung den Storage-Pfad nicht blockiert.
 */
function reconcileTaskScheduling(task: Task | null, taskId: string): void {
  if (!task) {
    cancelTaskNudge(taskId).catch(() => {});
    cancelTaskReminder(taskId).catch(() => {});
    return;
  }
  scheduleTaskNudge(task).catch(() => {});
  scheduleTaskReminder(task).catch(() => {});
}

// ── The task store and its rules in the core (3897b) ──
//
// Loading, writing and every rule of this part run in card 5's core
// (`core/src/cards/day/tasks.rs`). A writer there answers its return value and,
// in order, what happens around the store (`fx`): the change events, the
// hand-overs to the own devices, the reminder plan, the proof photos, the
// messages to other members, the notices. They are replayed here, in that
// order. What only this platform knows is handed in — a new id, today — or
// answered when the core asks (`need`): the local instant of a wall-clock
// time, the local day of a stamp, `Date.parse` of a stored stamp.

type TaskNeed = { k: "wall" | "day" | "parse" | "proven"; t: string };
type TaskClock = { walls: Record<string, number | null>; days: Record<string, string | null>; parses: Record<string, number | null>; provens: Record<string, boolean> };
type TaskEffect =
  | { e: "saved"; store: "tasks" | "lists" }
  | { e: "upsert"; task: Task; mode: "add" | "update" }
  | { e: "remove"; id: string }
  | { e: "schedule"; task: Task }
  | { e: "unschedule"; id: string }
  | { e: "photos"; id: string }
  | { e: "inviteRemoval"; task: Task }
  | { e: "listUpsert"; list: StoredTaskList; mode: "add" | "update" }
  | { e: "listRemove"; id: string }
  | { e: "listRevoke"; list: StoredTaskList; origin: RevokeOrigin; ids: string[] }
  | { e: "push"; kind: "threshold" | "parentDone"; title: string; id: string }
  | { e: "unreadable"; key: string; chars: number };
type TaskAnswer<T> = { need: TaskNeed[] } | { ret?: T; error?: string; fx?: TaskEffect[] };

function answerClock(clock: TaskClock, need: TaskNeed[], peer: string | null): void {
  for (const n of need) {
    if (n.k === "proven") {
      // Card 4's person index: is this device the line's person (proven)?
      clock.provens[n.t] = isSenderAccountProven(n.t, peer);
    } else if (n.k === "day") {
      const d = new Date(n.t);
      clock.days[n.t] = Number.isNaN(d.getTime()) ? null : toDateStr(d);
    } else {
      const ms = Date.parse(n.t);
      (n.k === "wall" ? clock.walls : clock.parses)[n.t] = Number.isNaN(ms) ? null : ms;
    }
  }
}

function replayTaskEffects(fx: TaskEffect[] | undefined): void {
  for (const e of fx ?? []) {
    switch (e.e) {
      case "saved": if (e.store === "tasks") notifyTasksChanged(); else notifyTaskListsChanged(); break;
      case "upsert": broadcastTaskUpsert(e.task, e.mode); break;
      case "remove": broadcastTaskRemove(e.id); break;
      case "schedule": reconcileTaskScheduling(e.task, e.task.id); break;
      case "unschedule": reconcileTaskScheduling(null, e.id); break;
      case "photos": void deleteAttachmentsForGroup(e.id).catch(() => {}); break;
      case "inviteRemoval": dispatchInviteRemovalMessages(e.task); break;
      case "listUpsert": broadcastTaskListUpsert(e.list, e.mode); break;
      case "listRemove": broadcastTaskListRemove(e.id); break;
      case "listRevoke": dispatchListRevokeMessages(e.list, e.origin, e.ids); break;
      case "push":
        if (e.kind === "threshold") {
          // Trigger 6 (1155e): Aufgabe wird durch Schwellen-Erreichen sichtbar.
          firePushTrigger("task_threshold_reached", { title: e.title, body: i18n.t('settings.pushTriggerThresholdReached'), tag: `aregoland-trigger-${e.id}` });
        } else {
          // Trigger 7 (1155e): Parent ist durch Sub-Cascade automatisch fertig.
          firePushTrigger("task_parent_auto_done", { title: e.title, body: i18n.t('settings.pushTriggerParentAutoDone'), tag: `aregoland-cascade-${e.id}` });
        }
        break;
      case "unreadable": logDiag("day", "task store unreadable", `key=${e.key} chars=${e.chars}`); break;
    }
  }
}

/** One call of the core's task part, the platform's answers given until it stops asking. */
function tasksCall<T>(act: boolean, q: string, args: Record<string, unknown>): T {
  const clock: TaskClock = { walls: {}, days: {}, parses: {}, provens: {} };
  const peer = (args.peer as string | null | undefined) ?? null;
  for (;;) {
    const call = act ? actDay : askDay;
    const done = call<TaskAnswer<T>>("tasks", q, { ...args, clock });
    if ("need" in done) {
      answerClock(clock, done.need, peer);
      continue;
    }
    replayTaskEffects(done.fx);
    if (done.error !== undefined) throw new Error(done.error);
    return done.ret as T;
  }
}

const tasksAsk = <T>(q: string, args: Record<string, unknown> = {}): T => tasksCall<T>(false, q, args);
const tasksAct = <T>(q: string, args: Record<string, unknown> = {}): T => tasksCall<T>(true, q, args);

/** A writer that asks for its new id once its rules let it write. */
function tasksActWithId<T>(q: string, args: Record<string, unknown>): T {
  const first = tasksAct<T | { needId: true }>(q, args);
  if (first && typeof first === "object" && "needId" in first) return tasksAct<T>(q, { ...args, newId: crypto.randomUUID() });
  return first as T;
}

/**
 * Normalisiert `Task.dependsOn` defensiv zur Liste — für Tasks, die NICHT über
 * `loadTasks()` gelaufen sind (P2P-`task_invite`, Geräte-Sync-Replikate von
 * Alt-Versionen): Bestand-Einzelobjekt ⇒ `[obj]`, fehlend ⇒ `[]`; die
 * nummerierten Members eines Alt-Geräte-Spreads werden als Liste
 * zurückgewonnen (die Regel steht im Kern, `tasks.rs` `dependencies`).
 */
export function taskDependencies(task: Task): TaskDependency[] {
  // Without the member there is nothing to read — the views ask per task.
  if ((task as { dependsOn?: unknown }).dependsOn == null) return [];
  return tasksAsk<TaskDependency[]>("deps", { task });
}

/**
 * The tasks, shelf-aware (2944 f14: a write the storage refused lies on the
 * shelf and is the meant state); an unreadable store is put aside before `[]`
 * (e15). The old completion list and the old single trigger are lifted.
 */
export function loadTasks(): Task[] {
  return tasksAsk<Task[]>("load");
}

/**
 * Stores the task list. `false` = the storage refused it (2944): the state then
 * lies on the shelf of `local-store.ts` (kept across a restart since 1445t),
 * `loadTasks` reads it back from there, the next successful write retries it,
 * and the Day storage card shows the refusal (`TASKS_KEY` in
 * `DAY_STORAGE_KEYS`). The callers keep mirroring: what lies on the shelf is
 * this device's meant state, not a lost one.
 */
export function saveTasks(tasks: Task[]): boolean {
  return tasksAct<boolean>("save", { tasks });
}

/**
 * A new task. A sub-task's parent (1155a) must exist and may not be a sub-task
 * itself („max 1 Sub-Ebene"); an unknown parent is dropped, a deeper one throws
 * — the UI shows the message.
 */
export function addTask(
  input: Omit<Task, "id" | "createdAt" | "status" | "updatedAt"> & { status?: Task["status"] },
): Task {
  return tasksActWithId<Task>("add", { input });
}

/** A change; on an occurrence id (master@date) it acts on the master's maps. */
export function updateTask(id: string, patch: Partial<Omit<Task, "id" | "createdAt">>): Task | undefined {
  return tasksAct<Task | undefined>("update", { id, patch });
}

/** Removes the task with its sub-tasks (5.34); an occurrence id ticks that occurrence instead. */
export function removeTask(id: string): void {
  removeTaskInternal(id, true);
}

function removeTaskInternal(id: string, notifyInvitees: boolean): void {
  tasksAct("remove", { id, notify: notifyInvitees });
}

function dropApprovalPhotos(task: Task): void {
  if (!task.requiresApproval && !isInvitedTask(task)) return;
  void deleteAttachmentsForGroup(task.id).catch(() => {});
}

/**
 * Geteilte Aufgabe gelöscht → die anderen Beteiligten müssen es erfahren, sonst
 * lebt sie wieder auf (Sender-Edit oder Outbox-Retry schickt sie zurück):
 *  - Ich bin der Einlade-Sender → `task_invite_revoke` an alle Mitglieder, die
 *    Aufgabe wird dort ebenfalls entfernt.
 *  - Ich bin Empfänger → `task_invite_decline` an Sender + übrige Mitglieder,
 *    ich werde aus der Mitglieder-Liste ausgetragen und bekomme keine Re-Invites.
 * Versand läuft über die Task-Outbox (`use-calendar-sync-outbox`), offline-fest.
 */
function dispatchInviteRemovalMessages(task: Task): void {
  if (typeof window === "undefined") return;
  const members = task.invitedMembers ?? [];
  if (members.length === 0) return;
  const me = loadIdentity();
  if (!me) return;
  // Geteilte Aufgaben replizieren via Geräte-Sync mitsamt `invitedBy`/
  // `invitedMembers` auf alle eigenen Geräte — die Rollen-Entscheidung und die
  // gemeldete Identität müssen deshalb KONTO-weit gedacht sein, nicht pro Gerät:
  // Lösche ich auf dem Zweitgerät, ist `invitedBy` bzw. mein Mitglieder-Eintrag
  // die deviceId des Erstgeräts, nicht meine eigene.
  const myIds = new Set<string>([me.deviceId, ...ownDeviceIds()]); // 3301 (H5c): profiles too
  const others = members
    .map((m) => m.deviceId)
    .filter((d) => d && !myIds.has(d));
  if (task.invitedBy && !myIds.has(task.invitedBy)) {
    // Ich bin Empfänger: als DER Mitglieder-Eintrag austragen, der mein Konto
    // vertritt — sonst läuft der Austrag beim Sender ins Leere (kein Eintrag
    // mit der Zweitgeräte-ID vorhanden).
    const myEntry = members.find((m) => myIds.has(m.deviceId));
    const msg: TaskInviteDeclineMessage = {
      _t: "task_invite_decline",
      taskId: task.id,
      deviceId: myEntry?.deviceId ?? me.deviceId,
      name: myEntry?.name ?? ownShareableNameAs(myEntry?.deviceId),
      updatedAt: nowIso(),
    };
    const recipients = Array.from(new Set([task.invitedBy, ...others]));
    window.dispatchEvent(new CustomEvent("aregoland-send-task-invite-decline", {
      detail: { msg, recipientDeviceIds: recipients },
    }));
  } else {
    if (others.length === 0) return;
    // `senderDeviceId` muss dem `invitedBy` der Empfänger-Kopien entsprechen,
    // sonst weist `applyRemoteInviteRevoke` den Rückzug als fremd ab.
    const msg: TaskInviteRevokeMessage = {
      _t: "task_invite_revoke",
      taskId: task.id,
      senderDeviceId: task.invitedBy ?? me.deviceId,
      origin: "deleted",
      deletedAt: nowIso(),
    };
    // 2076 (0.1.68): the withdrawn task stays at its place, struck through,
    // until the withdrawal is over there — the snapshot is what it stands on.
    noteWithdrawalEcho({
      object: "task",
      id: task.id,
      title: task.title,
      at: Date.now(),
      listId: task.listId,
      dueDate: task.dueDate,
      recurring: !!task.recurrence,
      color: task.color,
      msg,
    });
    window.dispatchEvent(new CustomEvent("aregoland-send-task-invite-revoke", {
      detail: { msg, recipientDeviceIds: others },
    }));
  }
}

/**
 * Rückzug einer geteilten Liste an die Mitglieder (817b). Anders als bei
 * Einzel-Aufgaben löscht der Empfänger nichts still — der `task_list_invite_revoke`
 * markiert die Liste dort als entscheidungs-offen (Behalten/Löschen-Banner).
 *  - `origin: 'deleted'` → an ALLE Mitglieder außer den eigenen Geräten (der
 *    Ersteller hat die ganze Liste gelöscht).
 *  - `origin: 'removed'` → nur an die übergebenen `recipientIds` (rausgeworfene
 *    Mitglieder).
 * Nur der Ersteller zieht zurück; ein Empfänger (`list.invitedBy` zeigt auf ein
 * fremdes Konto) löscht ausschließlich lokal. Versand offline-fest über die
 * Task-Outbox (`use-calendar-sync-outbox`).
 */
function dispatchListRevokeMessages(
  list: StoredTaskList,
  origin: RevokeOrigin,
  recipientIds: string[],
): void {
  if (typeof window === "undefined") return;
  const me = loadIdentity();
  if (!me) return;
  const myIds = new Set<string>([me.deviceId, ...ownDeviceIds()]); // 3301 (H5c): profiles too
  // Nur der Ersteller darf zurückziehen. Eine selbst angelegte Liste trägt kein
  // `invitedBy`; eine eingeladene trägt das fremde Ersteller-Konto → dann bin ich
  // nur Empfänger und schicke nichts.
  if (list.invitedBy && !myIds.has(list.invitedBy)) return;
  const others = recipientIds.filter((d) => d && !myIds.has(d));
  if (others.length === 0) return;
  const msg: TaskListInviteRevokeMessage = {
    _t: "task_list_invite_revoke",
    listId: list.id,
    senderDeviceId: list.invitedBy ?? me.deviceId,
    origin,
    deletedAt: nowIso(),
  };
  // 2076 (0.1.68): a deleted list stays at its bubble head until its
  // withdrawal is over there. An un-invitation leaves the list standing — no
  // snapshot for that.
  if (origin === "deleted") {
    noteWithdrawalEcho({ object: "task-list", id: list.id, title: list.title, at: Date.now(), msg });
  }
  window.dispatchEvent(new CustomEvent("aregoland-send-task-list-invite-revoke", {
    detail: { msg, recipientDeviceIds: others },
  }));
}

// ── TaskLists CRUD ──

function loadStoredTaskLists(): StoredTaskList[] {
  // Same door as `loadTasks` (shelf-aware, unreadable text kept aside — 2944).
  return tasksAsk<StoredTaskList[]>("lists");
}

function saveStoredTaskLists(lists: StoredTaskList[]): void {
  tasksAct("saveLists", { lists });
}

/**
 * Liefert alle TaskLists mit zur Laufzeit aufgelösten `items` aus `aregoland_tasks`.
 * Reihenfolge der `items` folgt der Reihenfolge in der Tasks-Liste.
 */
export function loadTaskLists(): TaskList[] {
  return tasksAsk<TaskList[]>("listsFull");
}

export function addTaskList(input: Omit<TaskList, "id" | "createdAt" | "items" | "updatedAt">): TaskList {
  return tasksActWithId<TaskList>("addList", { input });
}

export function updateTaskList(
  id: string,
  patch: Partial<Pick<TaskList, "title">>,
): TaskList | undefined {
  return tasksAct<TaskList | undefined>("updateList", { id, patch });
}

/**
 * Entfernt die Liste. Tasks der Liste bleiben bestehen — ihre `listId` wird
 * gelöscht, sodass sie als freistehende Tasks weiterleben (kein Datenverlust).
 * War die Liste GETEILT (817b), verlieren die frei werdenden Items ihre Teilung
 * und die Mitglieder bekommen einen `task_list_invite_revoke` (origin
 * `deleted`) — sie entscheiden bei sich Behalten/Löschen.
 */
export function removeTaskList(id: string): void {
  tasksAct("removeList", { id });
}

// ── Recurrence-Vorkommen (Sub c, 1108c) ──

/**
 * Erkennt eine Vorkommen-ID der Form `masterId@YYYY-MM-DD`. Liefert `null`,
 * wenn `id` keine Vorkommen-ID ist (z.B. einfache UUID). The core reads the
 * same form (`tasks.rs` `parse_occ`); this twin is asked per task in the
 * views' render loops, held equal by the vectors (3897b).
 */
export function parseTaskOccurrenceId(id: string): { masterId: string; date: string } | null {
  const sepIdx = id.indexOf(TASK_OCCURRENCE_SEP);
  if (sepIdx < 0) return null;
  const masterId = id.slice(0, sepIdx);
  const date = id.slice(sepIdx + 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return { masterId, date };
}

/** Baut die Vorkommen-ID für den Master + Datum. */
export function buildTaskOccurrenceId(masterId: string, date: string): string {
  return `${masterId}${TASK_OCCURRENCE_SEP}${date}`;
}


/**
 * Expandiert alle wiederkehrenden Tasks im Bestand auf ihre Vorkommen im
 * Bereich `[rangeStart, rangeEnd]` (jeweils YYYY-MM-DD inklusiv): virtuelle
 * Tasks (ID `master@date`, eigener Status).
 */
export function expandTaskOccurrences(tasks: Task[], rangeStart: string, rangeEnd: string): Task[] {
  return tasksAsk<Task[]>("expand", { tasks, rangeStart, rangeEnd });
}

/** Ein Vorkommen erledigt — bzw. bei Multi-Tap (1155a) Counter +1; Snooze geht. */
export function markTaskOccurrenceDone(masterId: string, date: string): Task | undefined {
  return tasksAct<Task | undefined>("occDone", { masterId, date });
}

/** Counter −1 (1155a); bei 0 ist das Vorkommen wieder offen. */
export function unmarkTaskOccurrence(masterId: string, date: string): Task | undefined {
  return tasksAct<Task | undefined>("occUnmark", { masterId, date });
}

/** Vorkommen ganz zurück auf offen, egal wie hoch der Zähler stand (1161d). */
export function clearTaskOccurrence(masterId: string, date: string): Task | undefined {
  return tasksAct<Task | undefined>("occClear", { masterId, date });
}

/** Verschiebt ein einzelnes Vorkommen in den Snooze-Zustand. */
export function snoozeTaskOccurrence(masterId: string, date: string, until: string): Task | undefined {
  return tasksAct<Task | undefined>("occSnooze", { masterId, date, until });
}

/** „Absagen" on one occurrence (3300c): out of that day, nothing counted. */
export function cancelTaskOccurrence(masterId: string, date: string): Task | undefined {
  return tasksAct<Task | undefined>("occCancel", { masterId, date });
}

// ── Tag-Filter & Status-Übergänge ──

/**
 * Markiert eine Aufgabe als erledigt: ein Vorkommen bzw. ein Serien-Master
 * zählt das Datum hoch (nur an echten Serien-Tagen, 158b/B2), eine einmalige
 * Aufgabe wird `done` mit Cascade-Down auf die Subs und Cascade-Up zum Parent.
 * Ein Trigger wird gestempelt; eine dadurch sichtbar gewordene Aufgabe meldet
 * sich (1155e).
 */
export function markTaskDone(id: string, date?: string): Task | undefined {
  return tasksAct<Task | undefined>("done", { id, date, today: todayIso(), localToday: localTodayIso() });
}

/** Gegenstück zu `markTaskDone` (`lastResolvedAt` bleibt). */
export function unmarkTaskDone(id: string, date?: string): Task | undefined {
  return tasksAct<Task | undefined>("unmark", { id, date, today: todayIso() });
}

/** Snooze bis `until` (ISO-Datetime oder YYYY-MM-DD). */
export function snoozeTask(id: string, until: string): Task | undefined {
  return tasksAct<Task | undefined>("snooze", { id, until });
}

/** „Absagen" (3300c): aus dem Tag, ohne erledigt zu zählen. */
export function cancelTask(id: string): Task | undefined {
  return tasksAct<Task | undefined>("cancel", { id });
}

/**
 * „Absagen" / „Rückgängig" on a SHARED task (Aras 3300m, built 3300n): the
 * call-off ends it for every member. Last write wins per key (`at`); an older
 * mark changes nothing. Returns the stored task when it changed.
 */
export function applyTaskCancelMark(taskId: string, key: string, mark: TaskCancelMark): Task | undefined {
  return tasksAct<Task | undefined>("cancelMark", { taskId, key, mark });
}

/** „Wieder öffnen" / „Rückgängig" (3300c): zurück auf offen, was auch immer es beendet hat. */
export function reopenTask(id: string): Task | undefined {
  return tasksAct<Task | undefined>("reopen", { id, today: todayIso() });
}

// ── Priorität (Aufgabe 803) ──────────────────────────────────────────────────

/**
 * Effektive Priorität: die gesetzte (1–10, fehlend 5), bei „mit Prio"
 * (`priorityEscalation`) einer Serie +1 je verpasstem Vorkommen seit der
 * letzten Erledigung, Deckel 10. Bei Vorkommen den MASTER übergeben.
 */
export function effectiveTaskPriority(task: Task, today: string = todayIso()): number {
  return tasksAsk<number>("priority", { task, today });
}

// ── Trigger-Engine (1155a) ───────────────────────────────────────────────────

/** Gesamt-Erledigungen (Multi-Tap), optional nur Vorkommen nach `sinceDate`. */
export function getTotalCompletionCount(task: Task, sinceDate?: string): number {
  return tasksAsk<number>("completions", { task, sinceDate });
}

/** Ist der Termin (bzw. sein Vorkommen) heute vorbei? Für den Blocker-Picker. */
export function isCalendarEventPast(ev: CalendarEvent, occurrenceDate?: string): boolean {
  return tasksAsk<boolean>("eventPast", { ev, occurrenceDate, localToday: localTodayIso() });
}

/**
 * Prüft einen einzelnen Blocker-Eintrag (805). Fehlende Quelle (gelöscht?)
 * ⇒ großzügig erfüllt — sonst verschwände die Aufgabe unwiederbringlich.
 */
export function isTaskDependencyMet(
  dep: TaskDependency,
  allTasks: Task[],
  today: string,
  events: CalendarEvent[],
): boolean {
  return tasksAsk<boolean>("depMet", { dep, allTasks, today, events, localToday: localTodayIso() });
}

/**
 * Ist die Aufgabe heute sichtbar? Ohne `dependsOn` immer; sonst müssen ALLE
 * Blocker-Einträge erfüllt sein (805). `events` optional — ohne werden die
 * gespeicherten Termine gelesen, wenn ein Termin-Blocker dranhängt.
 */
export function isTaskVisible(
  task: Task,
  allTasks: Task[],
  today: string,
  events?: CalendarEvent[],
): boolean {
  // Without the member there is nothing to read — the views ask per task.
  if ((task as { dependsOn?: unknown }).dependsOn == null) return true;
  return tasksAsk<boolean>("visible", { task, allTasks, today, events, localToday: localTodayIso() });
}

/**
 * Sichtbar-ab-Datum (1155c): bei mehreren Blockern der späteste Einzel-Wert;
 * `undefined`, wenn eine Count-Schwelle noch offen ist oder kein Blocker da.
 */
export function getTaskBecameVisibleDate(
  task: Task,
  allTasks: Task[],
  events?: CalendarEvent[],
): string | undefined {
  if ((task as { dependsOn?: unknown }).dependsOn == null) return undefined;
  return tasksAsk<string | undefined>("becameVisible", { task, allTasks, events });
}

/**
 * Cascade-Up: sind alle einmaligen Sub-Aufgaben eines Parents erledigt, wird
 * der Parent `done` (Recurrente Subs zählen nicht; idempotent).
 */
export function resolveCascadeUp(taskId: string): Task | undefined {
  return tasksAct<Task | undefined>("cascadeUp", { taskId });
}
/** Heutiges Datum in LOKALER Zeit (YYYY-MM-DD) — Termine leben in lokaler
 *  Wanduhrzeit, deshalb muss der „ist der Termin-Tag wirklich jetzt?"-Vergleich
 *  lokal rechnen (todayIso() ist UTC und kippt je nach Zeitzone Stunden
 *  früher/später um). */
function localTodayIso(): string {
  const d = new Date();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${d.getFullYear()}-${m < 10 ? '0' : ''}${m}-${day < 10 ? '0' : ''}${day}`;
}

// ── Eingeladene Mitglieder (Sub d, 1108d) ────────────────────────────────────

/**
 * True, wenn die Aufgabe ein kollaboratives Objekt mit Mitgliedern ist —
 * unabhängig davon, ob ich Sender oder Empfänger bin.
 */
export function isInvitedTask(task: Task): boolean {
  return Array.isArray(task.invitedMembers) && task.invitedMembers.length > 0;
}

/**
 * True when the content of a shared task or list belongs to someone else: it
 * carries an author (`invitedBy`) and that author is not this device. Title,
 * members and items are then read-only here — only the own status is kept
 * separately. The one place this rule stands (163b): the editor's read-only
 * switch and the save guards in DayView ask it, and so does the gate test
 * `tests/task-item-ownership.smoke.mjs` — before 1352 the test rebuilt the
 * rule itself and stayed green with the guard commented out.
 */
export function isContentLockedFor(
  item: { invitedBy?: string },
  myDeviceId: string | null | undefined,
): boolean {
  // Account-wide (2944 e5): the author is ME when `invitedBy` is any of my own
  // linked devices — a shared task made on my first device is mine to edit on
  // the second one too (the rule: `members.rs` `locked`).
  return tasksAsk<boolean>("locked", { item, myDeviceId, own: [...ownDeviceIds()] });
}

/** Konto-weite „ich"-Sicht: eigene deviceId + verknüpfte eigene Geräte. */
export function ownDeviceIds(): Set<string> {
  const me = loadIdentity();
  const own = new Set<string>([me?.deviceId ?? "", ...loadOwnLinkedDeviceIds()]);
  // 3301 (H5c): the person's further identities (profiles) are me too — a task
  // shared under a profile is the person's own, answered as that profile.
  for (const r of listIdentities()) for (const d of r.deviceIds) own.add(d);
  own.delete("");
  return own;
}

/**
 * Index of MY member entry (2944 e5): the entry under this device's id, else
 * the entry of one of my linked devices — a task shared to my account carries
 * me under the id it was invited with, which can be my other device. Without
 * this the second device answered as a second person (a duplicate entry).
 * `-1` when my account takes no part.
 */
export function ownMemberIndex(
  members: readonly TaskInvitedMember[] | undefined,
  myDeviceId: string,
  own: Set<string> = ownDeviceIds(),
): number {
  return tasksAsk<number>("ownMember", { members, myDeviceId, own: [...own] });
}

/**
 * One member's state on one day (2944 e6). On a recurring task with a date the
 * member's own per-occurrence mark counts (missing = open); an entry written by
 * an older version (no `occurrences` map) still answers with its task-wide
 * `status`, as it always did.
 */
export function memberStatusOn(member: TaskInvitedMember, date?: string): TaskStatus {
  return tasksAsk<TaskStatus>("memberOn", { member, date });
}

/**
 * Spiegelt den eigenen Status in `invitedMembers` und in `task.status`. Wird
 * lokal aufgerufen, wenn der Nutzer eine eingeladene Aufgabe abhakt / snoozt.
 *
 * MY entry is found account-wide ({@link ownMemberIndex}, 2944 e5) and keeps the
 * id it was invited under. A RECURRING task with an occurrence id (2944 e6)
 * writes the state of THAT occurrence only: `occurrences[date]` on my entry plus
 * my own `completedDates`/`snoozedDates` — the entry's task-wide `status` is left
 * alone (it would show one tick on every day of the series).
 *
 * Liefert den aktualisierten Master-Task. Nicht über `updateTask` — wir
 * brauchen Kontrolle über den `updatedAt`-Stempel im Mitglieder-Eintrag.
 */
export function setLocalMemberStatus(
  taskId: string,
  deviceId: string,
  name: ShareableName,
  status: TaskStatus,
  snoozedUntil?: string,
): Task | undefined {
  return tasksAct<Task | undefined>("myStatus", { taskId, deviceId, name, status, snoozedUntil, own: [...ownDeviceIds()] });
}

/**
 * Which member entries an incoming answer belongs to — the answering PERSON's
 * entries, not only the one carrying that device's literal id (1967a); only
 * proven siblings count (S13), read from the line (S17). The members' own
 * writers run this rule in the core (`members.rs` `answerers`); the received
 * decline below still asks it here until it moves too (3897r).
 */
function answererEntries(
  members: TaskInvitedMember[],
  answeringDeviceId: string,
  transportPeerId: string | null,
): number[] {
  const hits: number[] = [];
  members.forEach((m, i) => {
    if (!m.deviceId) return;
    if (m.deviceId === answeringDeviceId || isSenderAccountProven(m.deviceId, transportPeerId)) {
      hits.push(i);
    }
  });
  return hits;
}

/**
 * Merged einen via P2P empfangenen Status-Update eines Mitglieds in den lokalen
 * Task. LWW gegen den bestehenden `updatedAt`-Stempel im Mitglieder-Eintrag.
 *
 * The entry is found per PERSON ({@link answererEntries}, 1967a) and keeps the
 * id it was invited under: the answer says WHAT the person reports, not which
 * of her devices she is today. Without that, a sibling's report rewrote the
 * entry's id under the delivery anchors and pushed her in twice.
 *
 * `occDate` (2944 e6): the report is about ONE occurrence of a recurring task —
 * it lands in `occurrences[occDate]` of the entry (per-key LWW), the task-wide
 * `status` stays. Without a date (older sender) the report is task-wide, as it
 * always was.
 *
 * Own devices (2944 e9): the change goes to my other devices WITHOUT a master
 * bump — their replica merge takes the entry over (it is newer there), and no
 * foreign status turns into a content edit of mine.
 *
 * Liefert true, wenn ein Update angewendet wurde.
 */
export function applyRemoteMemberStatus(
  taskId: string,
  member: TaskInvitedMember,
  transportPeerId: string | null,
  occDate?: string,
  snoozedUntil?: string,
): boolean {
  // The answering PERSON's entries, proven on THIS line (1967a): the core asks
  // card 4's index per entry; an unknown sender joins only from the task's list.
  return tasksAct<boolean>("remoteStatus", { taskId, member, peer: transportPeerId, occDate, snoozedUntil });
}

// ── Freigabe-Aufgaben (5.60): melden → bestätigen/ablehnen ───────────────────

/**
 * Meldet die eigene Erledigung einer Freigabe-Aufgabe (5.60) — setzt den
 * Schwebe-Zustand `pendingApproval` am eigenen Mitglieder-Eintrag. Der Status
 * bleibt `open` (die Aufgabe gilt erst mit der Bestätigung des Urhebers als
 * erledigt); ein bestehender Snooze wird geräumt. Rückzug der Meldung läuft
 * über den regulären Status-Weg (`setLocalMemberStatus(…, 'open')` — der baut
 * den Eintrag ohne `pendingApproval` neu).
 *
 * Nur für Aufgaben ohne `recurrence` — Freigabe pro Vorkommen gibt es nicht.
 */
export function reportLocalApproval(
  taskId: string,
  deviceId: string,
  name: ShareableName,
  report: TaskApprovalReport,
  occDate?: string,
): Task | undefined {
  return tasksAct<Task | undefined>("report", { taskId, deviceId, name, report, occDate, own: [...ownDeviceIds()] });
}

/**
 * Merged eine via P2P empfangene Erledigungs-Meldung (`task_approval_report`)
 * in den lokalen Task — LWW gegen den `updatedAt`-Anker des Mitglieder-Eintrags
 * (analog {@link applyRemoteMemberStatus}).
 *
 * Härtung: greift nur auf echten Freigabe-Aufgaben (`requiresApproval`, ohne
 * `recurrence`) — ein manipulierter Client kann auf normalen Aufgaben keinen
 * Schwebe-Zustand erzeugen. Fehlender Task läuft still ins Leere (gelöschte
 * Aufgabe, keine Lösch-Notiz aus Approval-Paketen).
 *
 * **Zweitgerät-Propagation:** Bin ich das Urheber-Konto (`invitedBy` unter
 * meinen Geräten), wird die Meldung mit Master-Bump an meine eigenen Geräte
 * gebroadcastet — sonst erschiene der Prüf-Bedarf nur auf dem Gerät, das das
 * Paket empfangen hat, und bliebe auf dem gerade genutzten Gerät unsichtbar
 * (die Freigabe ist eine Bringschuld des Urhebers). Als reines Mitglied kein
 * Broadcast (fremde Meldung, analog `applyRemoteMemberStatus`).
 *
 * The reporting member is found per PERSON ({@link answererEntries}, 1967a).
 * This is the third place with the same shape as the two the finding named —
 * and it is reached by the same door: once a shared task lands on a person's
 * proven devices, the report can come from any of them, and device-exact it
 * would have pushed her in a second time under a second id.
 */
export function applyRemoteApprovalReport(
  taskId: string,
  member: { deviceId: string; name: ShareableName; updatedAt: string },
  report: TaskApprovalReport,
  transportPeerId: string | null,
  occDate?: string,
): boolean {
  return tasksAct<boolean>("remoteReport", { taskId, member, report, peer: transportPeerId, occDate, own: [...ownDeviceIds()] });
}


/**
 * Entscheidung des Urhebers über eine gemeldete Erledigung (5.60) — lokale
 * Schreibseite. `approved` setzt den Mitglieds-Status auf `done`, `rejected`
 * lässt ihn offen; beides räumt die Schwebe. Master-Stempel + Broadcast wie
 * {@link setLocalMemberStatus}, damit die eigenen Zweitgeräte des Urhebers
 * den Stand mitbekommen. Kein `task.status`-Spiegel — der Eintrag gehört
 * einem FREMDEN Mitglied, der eigene Status des Urhebers bleibt unberührt.
 *
 * Liefert den aktualisierten Master nur, wenn tatsächlich eine Meldung
 * schwebte (sonst `undefined` — z.B. Doppel-Tap nach bereits gefallener
 * Entscheidung).
 */
export function decideLocalApproval(
  taskId: string,
  memberDeviceId: string,
  decision: 'approved' | 'rejected',
  occDate?: string,
): Task | undefined {
  // Only the creator's account decides (5.60); the stamp lies after the
  // member's clock (2944 e4) — both in the core (`members.rs` `decide`).
  return tasksAct<Task | undefined>("decide", { taskId, memberDeviceId, decision, occDate, own: [...ownDeviceIds()] });
}

/**
 * Empfangs-Seite der Urheber-Entscheidung (`task_approval_decision`).
 *
 * WHO MAY DECIDE is the creator's ACCOUNT, checked in two legs: the handler
 * binds the claimed `senderDeviceId` to the line, and HERE the line has to
 * belong provably to the account of the locally stored creator —
 * `isSenderAccountProven(task.invitedBy, transportPeerId)` (1967f, the shape of
 * `approvalGuardAllowsDone` and of the list revoke). Genau die Lücke der
 * Haus-Variante (Rechte-Prüfung nur in der UI) wird damit NICHT kopiert.
 *
 * Until 1967f this line compared `senderDeviceId === task.invitedBy` and
 * claimed that only the creator's account could finalize. The comparison did
 * not hold that: the id is a packet field, so the creator's second device got
 * through by writing the creator's id, and was refused when it wrote its own
 * (measured, 1967g). What keeps another account out is the account check
 * against the line — then and now.
 *
 * LWW gegen den Mitglieder-`updatedAt`. Betrifft die Entscheidung den EIGENEN
 * Eintrag (konto-weit), wird der Master-Status gespiegelt (`done` inkl.
 * `completedAt`-Stempel bzw. wieder `open`) und an die eigenen Geräte
 * gebroadcastet; fremde Einträge bleiben ohne Master-Bump (Muster
 * {@link applyRemoteMemberStatus}).
 */
export function applyRemoteApprovalDecision(
  taskId: string,
  transportPeerId: string | null,
  memberDeviceId: string,
  decision: 'approved' | 'rejected',
  updatedAt: string,
  occDate?: string,
): boolean {
  return tasksAct<boolean>("remoteDecision", { taskId, peer: transportPeerId, memberDeviceId, decision, updatedAt, occDate, own: [...ownDeviceIds()] });
}

/**
 * Speichert eine empfangene eingeladene Aufgabe lokal. Wenn die Aufgabe noch
 * nicht im Topf liegt, wird sie hinzugefügt. Sonst wird sie gemerged:
 *
 * - **Inhalt** (Titel, Notiz, Datum, Recurrence …) folgt dem Sender per LWW
 *   über `task.updatedAt`.
 * - **Mitglieder-Stati** werden pro Eintrag über deren eigenen `updatedAt`
 *   gemerged (analog `applyRemoteMemberStatus`) — niemals das Array wholesale
 *   ersetzen, sonst überschreibt ein Sender-Broadcast den frischen eigenen
 *   Haken (Race: eigener Status fällt auf den Sender-Stand zurück).
 * - **Eigener `task.status` / `snoozedUntil`** werden aus dem EIGENEN
 *   Mitglieder-Eintrag abgeleitet, nie aus dem Sender-Stand — sonst leakt
 *   z.B. ein Sender-Snooze in den lokalen Tag-Filter.
 * - **`invitedBy` (Urheber)** kommt vom ITEM (`incoming.invitedBy`), nicht vom
 *   Absender: ein Listen-Invite trägt auch die Items der anderen Mitglieder mit
 *   (`applyReceivedListInvite`), gesendet vom Listen-Eigentümer. Gewänne der
 *   Absender, wanderte das Eigentum an fremden Items zum Listen-Eigentümer und
 *   der echte Urheber verlöre das Editier-Recht an seinem eigenen Eintrag.
 *   Der Absender ist nur Fallback für Items, die VOR dem Teilen angelegt wurden
 *   (`invitedBy: undefined`, `setListMembers` setzt es nicht nach) — dort ist
 *   der sendende Listen-Eigentümer tatsächlich der Urheber.
 *
 * Der Empfänger bekommt einen eigenen Mitglieder-Eintrag mit `status: 'open'`,
 * falls noch nicht vorhanden.
 */
/** Sub-Merge der Pro-Vorkommen-Meldungen (11.24): Union pro Tag, neuere Meldung
 *  (reportedAt) gewinnt — laufende Vorkommen bleiben erhalten (kein Wholesale-Verlust). */
function mergePendingApprovals(
  a?: Record<string, TaskApprovalReport>,
  b?: Record<string, TaskApprovalReport>,
): Record<string, TaskApprovalReport> | undefined {
  if (!a && !b) return undefined;
  const out: Record<string, TaskApprovalReport> = { ...(a ?? {}) };
  for (const [k, v] of Object.entries(b ?? {})) {
    // 3005: a broken report from a peer (`null`, not an object) is dropped —
    // reading `reportedAt` from it broke the whole receive.
    if (!v || typeof v !== 'object' || typeof v.reportedAt !== 'string') continue;
    const prev = out[k];
    if (!prev || typeof prev !== 'object' || Date.parse(v.reportedAt) > Date.parse(prev.reportedAt)) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Sub-Merge der Urheber-Bestätigungen (11.24): Union pro Tag, späteres
 *  confirmedAt gewinnt. Wächst NUR über den Urheber (Aufrufer prüft `senderIsOwner`). */
function mergeApprovedDates(
  a?: Record<string, string>,
  b?: Record<string, string>,
): Record<string, string> | undefined {
  if (!a && !b) return undefined;
  const out: Record<string, string> = { ...(a ?? {}) };
  for (const [k, v] of Object.entries(b ?? {})) {
    const prev = out[k];
    if (!prev || Date.parse(v) > Date.parse(prev)) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * 3005: die Pro-Vorkommen-Marken eines EMPFANGENEN Mitglieds-Eintrags, auf ihre
 * Form geprüft. Ungeprüft lag eine Marke `null` (oder ein Text statt einer Map)
 * im Speicher, reiste per Geräte-Sync weiter, und der Abgleich
 * (`mergeOccurrenceMarks`: `v.updatedAt`) brach dort ab. Eine kaputte Marke
 * fällt weg, die heilen bleiben; nichts Heiles übrig → `undefined`.
 */
const OCC_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TASK_STATUSES: readonly TaskStatus[] = ['open', 'done', 'snoozed'];
export function sanitizeOccurrenceMarks(raw: unknown): Record<string, TaskOccurrenceMark> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, TaskOccurrenceMark> = {};
  for (const [date, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!OCC_DATE_RE.test(date) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const m = v as Record<string, unknown>;
    if (!TASK_STATUSES.includes(m.status as TaskStatus) || typeof m.updatedAt !== 'string') continue;
    out[date] = {
      status: m.status as TaskStatus,
      updatedAt: m.updatedAt,
      ...(typeof m.snoozedUntil === 'string' ? { snoozedUntil: m.snoozedUntil } : {}),
    };
  }
  return Object.keys(out).length ? out : undefined;
}

export function applyReceivedInvite(
  incoming: Task,
  myDeviceId: string,
  myName: ShareableName,
  senderDeviceId: string,
  /**
   * Ist der Absender das (etablierte) Urheber-Konto? Nur dann darf ein Invite
   * auf einer Freigabe-Aufgabe (5.60) einen Mitglieds-Status auf `done` heben,
   * eine Meldung (`pendingApproval`) setzen, den `invitedBy` wechseln oder die
   * `requiresApproval`-Pflicht ausschalten. Sonst könnte ein manipulierter
   * Mitglieder-Client die Freigabe über den ungebundenen Invite-Weg umgehen
   * (der `task_status_update`-Weg ist bereits durch `approvalGuardAllowsDone`
   * gedeckt — dies schließt den funktionsgleichen Invite-Weg). Default `false`
   * (sicher): der Aufrufer muss die Urheberschaft ausdrücklich bestätigen.
   */
  senderIsOwner = false,
): Task | undefined {
  // Wiederbelebungs-Schutz: eine hier gelöschte Aufgabe darf ein nachzügelnder
  // Invite (Outbox-Retry / Re-Send mit altem Stand) nicht zurückbringen. Nur
  // ein nachweislich JÜNGERER Stand (Sender-Edit nach der Löschung, während ich
  // noch Mitglied war) überholt die Lösch-Notiz — gleiche Semantik wie der
  // Geräte-Sync (`internalSaveTask`).
  if (isResurrection(POT_TASK, incoming.id, incoming.updatedAt ? Date.parse(incoming.updatedAt) || 0 : 0)) {
    return undefined;
  }
  // Rückzugs-blinder Re-Invite: auch ein JÜNGERER Content-Stand bringt eine
  // hier gelöschte Aufgabe nur zurück, wenn der Sender die Löschung GESEHEN
  // hat. Anker ist MEIN Mitglieder-Eintrag im Paket: Nach einem Austritt
  // (`task_invite_decline`) trägt der Sender mich aus; erst eine bewusste
  // Neu-Einladung legt meinen Eintrag FRISCH an (DayView `buildInvitedMembers`
  // stempelt neue Mitglieder mit jetzt). Ein Edit, der meinen Austritt noch
  // nicht kannte, schickt dagegen meinen ALTEN Eintrag mit — nicht jünger als
  // die Lösch-Notiz → verwerfen. Ohne diesen Anker drückte „B tritt aus, A
  // editiert kurz danach" dem Ausgetretenen die Aufgabe wieder rein (der
  // Content-LWW allein kann die Fälle nicht unterscheiden). Konto-weit
  // gedacht: mein Eintrag läuft ggf. unter der Erstgeräte-ID (siehe
  // `dispatchInviteRemovalMessages`). Gilt genauso nach einem empfangenen
  // Rückzug (`applyRemoteInviteRevoke` setzt dieselbe Notiz).
  const deletedAtMs = tombstonedAt(POT_TASK, incoming.id);
  if (deletedAtMs > 0) {
    const ownIds = new Set<string>([myDeviceId, ...ownDeviceIds()]); // 3301 (H5c): profiles too
    const myEntry = (incoming.invitedMembers ?? []).find((m) => ownIds.has(m.deviceId));
    const myEntryTs = myEntry?.updatedAt ? Date.parse(myEntry.updatedAt) || 0 : 0;
    if (myEntryTs <= deletedAtMs) return undefined;
  }
  clearTombstone(POT_TASK, incoming.id);

  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === incoming.id);
  const stamp = nowIso();
  const existing = idx >= 0 ? all[idx] : undefined;

  // 817b: Ein lokal ENTKOPPELTES Item (das Mitglied hat auf einer zurückgezogenen
  // Liste „Behalten" gewählt → `invitedMembers`/`invitedBy` entfernt, `updatedAt`
  // frisch gestempelt) darf ein NACHZÜGELNDER (nicht neuerer) Invite nicht wieder
  // teilen. Sonst füllt der Member-Merge unten die alte Mitgliederliste ins
  // behaltene, private Item zurück, und ein späteres Abhaken schickte ein
  // `task_status_update` an ein längst zurückgezogenes Ex-Mitglied. Ein NEUERER
  // Invite (bewusste Neu-Einladung) kommt weiter durch. Greift nur bei bereits
  // lokal ungeteiltem Item (kein Urheber, keine Mitglieder) — der Erst-Empfang
  // (kein `existing`) und jede geteilte Aufgabe sind ausgenommen.
  const decoupledLocalTs = existing?.updatedAt ? Date.parse(existing.updatedAt) || 0 : 0;
  const incomingInviteTs = incoming.updatedAt ? Date.parse(incoming.updatedAt) || 0 : 0;
  if (existing && !existing.invitedBy && !(existing.invitedMembers?.length) && incomingInviteTs <= decoupledLocalTs) {
    return existing;
  }

  // Freigabe-Aufgabe (5.60): der `requiresApproval`-Stand richtet sich nach dem
  // ETABLIERTEN lokalen Wert (falls vorhanden), sonst dem eingehenden — sonst
  // könnte ein Angreifer die Pflicht durch einen Invite ohne das Feld abstreifen.
  const wasApprovalTask = !!existing?.requiresApproval;
  const isApprovalTask = wasApprovalTask || !!incoming.requiresApproval;
  // Nicht-Urheber-Invite auf einer Freigabe-Aufgabe: der Absender darf keine
  // Erledigung/Meldung fremder Mitglieder behaupten. Bei einer bereits lokal
  // etablierten Freigabe-Aufgabe (`wasApprovalTask`) greift der Schutz auch,
  // wenn der eingehende Stand das Feld (böswillig) weglässt.
  const guardMembers = (wasApprovalTask || isApprovalTask) && !senderIsOwner;

  // Mitglieder pro Eintrag über den eigenen updatedAt-Anker mergen — lokaler
  // Stand bleibt erhalten, sofern er nicht älter als der eingehende ist.
  const memberMap = new Map<string, TaskInvitedMember>();
  for (const m of existing?.invitedMembers ?? []) memberMap.set(m.deviceId, m);
  // On an ESTABLISHED task only the owner's account says who is in and what
  // the task says (2944, round-2 finding): any other proven sender — a member
  // relaying its copy — neither adds an entry nor speaks for another member's
  // entry. Until 2944 a member wrote a stranger into the task (who from then
  // on received every status) or rewrote the content with a newer stamp.
  const foreignRelay = !!existing && !senderIsOwner;
  for (const m of incoming.invitedMembers ?? []) {
    const local = memberMap.get(m.deviceId);
    if (foreignRelay && (!local || m.deviceId !== senderDeviceId)) continue;
    // Härtung (5.60): ein Nicht-Urheber-Invite darf `done`/`pendingApproval`
    // nicht durchbringen — done kommt ausschließlich über die Urheber-Decision
    // (`applyRemoteApprovalDecision`), eine Meldung über den gebundenen
    // `task_approval_report`-Weg. Der lokale Stand bleibt unangetastet.
    // Wholesale-Basis (Status/Name/Einzel-Slot pendingApproval) wie bisher:
    let base: TaskInvitedMember;
    if (guardMembers && (m.status === 'done' || m.pendingApproval)) {
      // Nicht-Urheber darf done/Einzel-Slot nicht durchbringen → lokalen Stand behalten.
      base = local ?? { deviceId: m.deviceId, name: m.name, status: 'open', updatedAt: m.updatedAt };
    } else if (!local || Date.parse(m.updatedAt) > Date.parse(local.updatedAt)) {
      base = m;
    } else {
      base = local;
    }
    // Pro-Vorkommen-Maps (11.24) SUB-mergen — unabhängig vom Wholesale-Stempel,
    // sonst überschriebe ein Invite laufende Vorkommen. `approvedDates`
    // (Bestätigt-Autorität) wächst NUR über den Urheber; `pendingApprovals`
    // ebenso nur über einen Urheber-Invite (der Melde-Weg läuft über
    // `task_approval_report`, nicht über den Invite).
    const mergedPending = guardMembers
      ? local?.pendingApprovals
      : mergePendingApprovals(local?.pendingApprovals, m.pendingApprovals);
    const mergedApproved = senderIsOwner
      ? mergeApprovedDates(local?.approvedDates, m.approvedDates)
      : local?.approvedDates;
    // Per-occurrence marks (2944 e6) merge per key, like the maps above; on an
    // approval task a non-owner invite brings none (the done of an occurrence
    // there is `approvedDates`, written by the owner only).
    const mergedOccurrences = guardMembers
      ? local?.occurrences
      : mergeOccurrenceMarks(local?.occurrences, sanitizeOccurrenceMarks(m.occurrences));
    const entry: TaskInvitedMember = { ...base, pendingApprovals: mergedPending, approvedDates: mergedApproved };
    if (mergedOccurrences) entry.occurrences = mergedOccurrences; else delete entry.occurrences;
    memberMap.set(m.deviceId, entry);
  }
  // The owner's word on WHO is in (2944 e8): an entry only I still hold, that
  // the owner's newer state does not carry and that did not change after it,
  // was taken out there (member removed from the task or its list). Kept, it
  // went on receiving every status of mine. Only the established owner's
  // account removes; my own entry is never removed here (my leave/removal runs
  // over decline/revoke).
  const myIds = new Set<string>([myDeviceId, ...ownDeviceIds()]); // 3301 (H5c): profiles too
  if (existing && senderIsOwner && Array.isArray(incoming.invitedMembers)) {
    const carried = new Set(incoming.invitedMembers.map((m) => m.deviceId));
    const incomingStamp = incoming.updatedAt ? Date.parse(incoming.updatedAt) || 0 : 0;
    for (const [id, m] of memberMap) {
      if (carried.has(id) || myIds.has(id)) continue;
      if ((Date.parse(m.updatedAt) || 0) <= incomingStamp) memberMap.delete(id);
    }
  }
  // MY entry account-wide (2944 e5): a task shared to my account may carry me
  // under my other device's id — a second entry for the same person would be a
  // duplicate member everywhere.
  let ownKey = memberMap.has(myDeviceId)
    ? myDeviceId
    : Array.from(memberMap.keys()).find((id) => myIds.has(id));
  if (!ownKey) {
    ownKey = myDeviceId;
    memberMap.set(myDeviceId, {
      deviceId: myDeviceId,
      name: myName,
      status: 'open',
      updatedAt: stamp,
    });
  }
  const members = Array.from(memberMap.values());
  const ownMember = memberMap.get(ownKey)!;

  // Inhalt per LWW: neuerer Stand gewinnt. Eigener Master-Stempel wird dabei
  // nicht künstlich gebumpt (analog applyRemoteMemberStatus).
  const existingTs = existing?.updatedAt ? Date.parse(existing.updatedAt) : 0;
  const incomingTs = incoming.updatedAt ? Date.parse(incoming.updatedAt) : 0;
  const content = existing && (foreignRelay || existingTs >= incomingTs) ? existing : incoming;

  // Urheber (`invitedBy`) ist bei JEDER etablierten Aufgabe stabil: ein
  // Nicht-Urheber-Invite darf ihn NICHT wechseln — sonst drehte ein Mitglied
  // das Eigentum auf sich und löschte die Aufgabe anschließend bei allen per
  // `task_invite_revoke` (dessen Prüfung allein an `invitedBy` hängt; ebenso
  // die Entscheidungs-Hoheit in `applyRemoteApprovalDecision`). Auch ein
  // lokal LEERES `invitedBy` bleibt leer — die Aufgabe ist dann selbst
  // angelegt und gehört MIR. Beim ersten Empfang (kein `existing`) lädt der
  // Invite legitim ein; dort gilt der behauptete Urheber.
  const nextInvitedBy = (existing && !senderIsOwner)
    ? existing.invitedBy
    : (incoming.invitedBy ?? senderDeviceId);
  // `requiresApproval` bei etablierter Freigabe-Aufgabe nicht durch einen
  // Nicht-Urheber-Invite abschaltbar (sonst fiele der done-Guard danach weg).
  const nextRequiresApproval = (wasApprovalTask && !senderIsOwner)
    ? existing!.requiresApproval
    : content.requiresApproval;

  // Master-Status/-Snooze aus dem EIGENEN Mitglieder-Eintrag. Recurrente
  // Aufgaben führen den Status pro Vorkommen — Master bleibt wie geliefert.
  // snoozedUntil lebt nicht im Member-Eintrag, daher beim eigenen Snooze den
  // lokalen Wert behalten (vom letzten setLocalMemberStatus).
  const ownSnoozedUntil =
    ownMember.status === 'snoozed' ? existing?.snoozedUntil : undefined;

  const merged: Task = {
    ...content,
    invitedMembers: members,
    invitedBy: nextInvitedBy,
    requiresApproval: nextRequiresApproval,
    status: content.recurrence ? content.status : ownMember.status,
    snoozedUntil: content.recurrence ? content.snoozedUntil : ownSnoozedUntil,
    // Eigener Erledigungs-Anker überlebt Sender-Inhalts-Edits (Forgejo #63) —
    // analog zum Status: der Kalender hängt Erledigte am completedAt-Tag auf,
    // ein Sender-Edit darf den Tag nicht verschieben/löschen.
    completedAt: content.recurrence
      ? content.completedAt
      : ownMember.status === 'done'
        ? (existing?.completedAt ?? content.completedAt)
        : undefined,
    // The per-occurrence maps are MY ticks on this device (2944 e6) — the
    // sender's own ticks never come into them. Until 2944 the content LWW put
    // the author's `completedDates` over mine: an occurrence he ticked showed
    // done for me, one I ticked fell open again with his next edit.
    completedDates: existing?.completedDates,
    snoozedDates: existing?.snoozedDates,
    occStamps: existing?.occStamps,
    updatedAt: content.updatedAt ?? stamp,
  };
  // 3005x: the own identity the task ARRIVED under speaks for it (`itemSpeaker`)
  // — recorded here on first receipt, kept after, never the sender's word.
  const arrivedAs = existing ? arrivedAsOf(existing) : myDeviceId;
  if (arrivedAs) (merged as Task & ArrivedItem).arrivedAs = arrivedAs;
  else delete (merged as Task & ArrivedItem).arrivedAs;

  if (idx < 0) all.push(merged);
  else all[idx] = merged;
  saveTasks(all);
  reconcileTaskScheduling(merged, merged.id);
  return merged;
}

/**
 * Der für die Urheber-Prüfung eines eingehenden Invites maßgebliche Urheber:
 * bei einer ETABLIERTEN Aufgabe der lokale Stand — eine lokale Aufgabe OHNE
 * `invitedBy` ist selbst angelegt und gehört MIR (`myDeviceId`). Nur beim
 * echten Erst-Empfang gilt der im Paket behauptete Urheber (der Invite lädt
 * legitim ein); sonst erklärte sich ein Absender per Payload zum Urheber.
 */
export function establishedTaskOwner(
  taskId: string,
  claimedOwner: string | undefined,
  myDeviceId: string,
): string | undefined {
  const local = loadTasks().find((t) => t.id === taskId);
  return local ? (local.invitedBy ?? myDeviceId) : claimedOwner;
}

/**
 * Empfangener Rückzug einer geteilten Aufgabe (`task_invite_revoke`, 817g): der
 * Ersteller hat sie gelöscht (`origin: 'deleted'`) oder mich entfernt
 * (`origin: 'removed'`). Statt still zu löschen (früheres Verhalten) wird die
 * Aufgabe als entscheidungs-offen markiert (`Task.revoked`) — die UI zeigt den
 * Behalten/Löschen-Banner, identisch zu Listen (817b). Idempotent (zweiter
 * Rückzug = No-Op). Der Banner-Zustand reist über den Geräte-Sync auf die
 * eigenen Geräte.
 *
 * WHO MAY WITHDRAW is the creator's ACCOUNT, and what carries that is one
 * check: the line the packet came in on belongs provably to the account of the
 * locally stored creator, `isSenderAccountProven(task.invitedBy,
 * transportPeerId)` (1967f) — the shape `handleTaskListInviteRevoke` has had
 * since 1477. The handler binds the claimed `senderDeviceId` to the same line
 * beforehand; that is the second leg, and neither replaces the other.
 *
 * Until 1967f the check here was `invitedBy === senderDeviceId`, and it held no
 * barrier: `senderDeviceId` is a field of the packet, so any line of the
 * creator's account got through by writing the creator's id into it — and the
 * creator's own second device, which wrote its OWN id, was turned away.
 * Measured (1967g): lying applied, the truth was refused. A line of another
 * account is refused both then and now; what stops it is the account check
 * against the line, not the id comparison.
 *
 * Ohne lokalen Treffer passiert bewusst NICHTS: der Ersteller ist dann
 * unbekannt, und ein beliebiges Mitglied könnte sonst mit einem vorauseilenden
 * Revoke eine noch unterwegs befindliche Einladung vorab blockieren.
 */
export function applyRemoteInviteRevoke(
  taskId: string,
  transportPeerId: string | null,
  origin: RevokeOrigin,
  deletedAtMs: number,
): boolean {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === taskId);
  if (idx < 0) return false;
  const target = all[idx];
  // Not the creator's account on this line → not a withdrawal (see above).
  if (!target.invitedBy || !isSenderAccountProven(target.invitedBy, transportPeerId)) return false;
  if (target.revoked && target.revoked.origin === origin) return true; // idempotent
  const next: Task = { ...target, revoked: { origin, at: deletedAtMs }, updatedAt: nowIso() };
  all[idx] = next;
  saveTasks(all);
  broadcastTaskUpsert(next, 'update');
  return true;
}

/**
 * „Behalten" auf einer zurückgezogenen Aufgabe (817g): die Aufgabe wird zur
 * eigenen, ENTKOPPELTEN Kopie — `invitedMembers`/`invitedBy`/`requiresApproval`
 * (alles Teilungs-Zustand) fallen weg, der `revoked`-Banner verschwindet. Kein
 * Tombstone. Synct auf die eigenen Geräte.
 */
export function keepRevokedTask(taskId: string): void {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === taskId);
  if (idx < 0 || !all[idx].revoked) return;
  const before = all[idx];
  const next: Task = { ...before, updatedAt: nowIso() };
  delete next.revoked;
  delete next.invitedMembers;
  delete next.invitedBy;
  delete next.requiresApproval; // Freigabe-Pflicht hängt am Teilen — privat sinnlos
  all[idx] = next;
  saveTasks(all);
  broadcastTaskUpsert(next, 'update');
  // Private now — the approval photos of the shared task have no place left (2944 e12).
  dropApprovalPhotos(before);
}

/**
 * „Löschen" auf einer zurückgezogenen Aufgabe (817g): lokal weg, mit Tombstone
 * (`POT_TASK`) gegen einen nachzügelnden Invite. Kein Mitglieder-Signal (der
 * Ersteller weiß bereits Bescheid); die eigenen Geräte ziehen still mit
 * (`removeTaskInternal` → `broadcastTaskRemove`).
 */
export function deleteRevokedTask(taskId: string): void {
  const target = loadTasks().find((t) => t.id === taskId);
  if (!target?.revoked) return;
  markTombstone(POT_TASK, taskId, Date.now());
  removeTaskInternal(taskId, false);
}

/**
 * Empfangener Austritt eines Mitglieds (`task_invite_decline`): das Mitglied
 * hat die geteilte Aufgabe lokal gelöscht → aus `invitedMembers` austragen,
 * damit spätere Edits keinen Re-Invite mehr an dieses Gerät schicken. LWW gegen
 * den `updatedAt` des Mitglieder-Eintrags (ein verspäteter Austritt überholt
 * keinen frischeren Re-Invite-Eintrag). Der Master-Stempel wird GEBUMPT und die
 * Änderung an die eigenen Geräte gesynct (`broadcastTaskUpsert`): der Geräte-Sync
 * merged Aufgaben als Ganzes per LWW — ohne Bump behielten die Zweitgeräte den
 * alten Mitglieder-Stand und würden das ausgetretene Mitglied beim nächsten
 * dortigen Edit wieder einladen. Der Austrag IST eine Inhalts-Änderung (anders
 * als die reine Status-Kosmetik in `applyRemoteMemberStatus`).
 *
 * WHO LEFT is the person, not the device ({@link answererEntries}, 1967a) — so
 * a leave sent from a sibling device is not dropped in silence any more, and it
 * takes EVERY entry of that person out. Leaving one behind would re-invite her
 * at the next edit, which is exactly what the function exists to prevent.
 *
 * LWW with more than one entry: the FRESHEST of them decides. A late leave must
 * not overtake a fresher re-invite, and where the two cannot be told apart the
 * person stays in the task — that is the state that loses nothing (**P16**).
 */
export function applyRemoteInviteDecline(
  taskId: string,
  deviceId: string,
  updatedAt: string,
  transportPeerId: string | null,
): boolean {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === taskId);
  if (idx < 0) return false;
  const master = all[idx];
  const members = master.invitedMembers ?? [];
  const hits = answererEntries(members, deviceId, transportPeerId);
  if (hits.length === 0) return false;
  const newest = Math.max(...hits.map((i) => Date.parse(members[i].updatedAt)));
  if (newest >= Date.parse(updatedAt)) return false;
  const leaving = new Set(hits.map((i) => members[i]));
  const remaining = members.filter((m) => !leaving.has(m));
  // Bleibt nur noch mein eigenes Konto übrig (alle eigenen Geräte-IDs zählen
  // dazu) → Aufgabe ist nicht mehr geteilt.
  const myIds = new Set<string>([
    loadIdentity()?.deviceId ?? "",
    ...ownDeviceIds(), // 3301 (H5c): profiles too
  ]);
  const stillShared = remaining.some((m) => !myIds.has(m.deviceId));
  const next: Task = {
    ...master,
    invitedMembers: stillShared ? remaining : undefined,
    invitedBy: stillShared ? master.invitedBy : undefined,
    updatedAt: nowIso(),
  };
  all[idx] = next;
  saveTasks(all);
  broadcastTaskUpsert(next, 'update');
  return true;
}

/**
 * Liest den etablierten Eigentümer einer lokalen geteilten Liste (817b) —
 * `undefined` bei fehlendem lokalem Treffer ODER bei einer selbst angelegten
 * (nicht eingeladenen) Liste. Der Aufrufer (`handleTaskListInviteRevoke`) prüft
 * damit konto-gebunden, ob ein eintreffender Rückzug wirklich vom Ersteller kommt
 * — der Empfänger speichert nur ein einzelnes Eigentümer-Gerät (`invitedBy`), der
 * Rückzug kann aber von jedem verknüpften Gerät desselben Kontos kommen.
 */
export function getTaskListOwner(listId: string): string | undefined {
  return loadStoredTaskLists().find((l) => l.id === listId)?.invitedBy;
}

/**
 * Empfangener Listen-Rückzug (817b): der Ersteller hat die Liste gelöscht
 * (`origin: 'deleted'`) oder mich entfernt (`origin: 'removed'`). Statt still zu
 * löschen wird die Liste als entscheidungs-offen markiert — die UI zeigt den
 * Behalten/Löschen-Banner. Die Absender-/Eigentümer-Prüfung macht der Aufrufer
 * (`handleTaskListInviteRevoke`, konto-gebunden gegen `getTaskListOwner`); hier
 * greift nur noch der Sanity-Check auf eine eingeladene Liste. Idempotent: ein
 * zweiter Rückzug (Outbox-Retry) findet die Liste schon markiert und tut nichts.
 * Der `revoked`-Zustand reist über den Geräte-Sync auf die eigenen Geräte, sodass
 * der Banner überall erscheint und eine spätere Entscheidung überall wirkt.
 */
export function applyRemoteListInviteRevoke(
  listId: string,
  origin: RevokeOrigin,
  deletedAtMs: number,
): boolean {
  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === listId);
  if (idx < 0) return false;
  const list = stored[idx];
  if (!list.invitedBy) return false; // eigene (nicht eingeladene) Liste — kein Rückzug
  if (list.revoked && list.revoked.origin === origin) return true; // idempotent
  const next: StoredTaskList = {
    ...list,
    revoked: { origin, at: deletedAtMs },
    updatedAt: nowIso(),
  };
  stored[idx] = next;
  saveStoredTaskLists(stored);
  broadcastTaskListUpsert(next, "update");
  return true;
}

/**
 * „Behalten" auf einer zurückgezogenen Liste (817b): die Liste wird zur eigenen,
 * ENTKOPPELTEN Kopie — Listen- und Item-Teilung (`invitedMembers`/`invitedBy`)
 * fallen weg, der `revoked`-Banner verschwindet. Kein Tombstone (ich will die
 * Liste ja behalten). Die Änderung synct auf die eigenen Geräte.
 */
export function keepRevokedList(listId: string): void {
  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === listId);
  if (idx < 0 || !stored[idx].revoked) return;
  const next: StoredTaskList = { ...stored[idx], updatedAt: nowIso() };
  delete next.revoked;
  delete next.invitedMembers;
  delete next.invitedBy;
  stored[idx] = next;
  saveStoredTaskLists(stored);
  broadcastTaskListUpsert(next, "update");
  // Items entkoppeln — ab jetzt meine eigenen, nicht mehr geteilt.
  const tasks = loadTasks();
  const touched: Task[] = [];
  for (const t of tasks) {
    if (t.listId === listId && (t.invitedMembers || t.invitedBy)) {
      delete t.invitedMembers;
      delete t.invitedBy;
      t.updatedAt = nowIso();
      touched.push(t);
    }
  }
  if (touched.length > 0) {
    saveTasks(tasks);
    for (const t of touched) broadcastTaskUpsert(t, "update");
  }
}

/**
 * „Löschen" auf einer zurückgezogenen Liste (817b): Liste UND ihre Items lokal
 * weg. Jede Entfernung setzt über den Geräte-Sync (`syncRemove`) eine Lösch-Notiz
 * (Tombstone), sodass ein nachzügelnder Invite die Liste/Items nicht wiederbelebt.
 * Kein Mitglieder-Signal — der Ersteller weiß bereits Bescheid (er hat gelöscht /
 * mich entfernt); die eigenen Geräte ziehen über den Geräte-Sync still mit.
 */
export function deleteRevokedList(listId: string): void {
  const items = loadTasks().filter((t) => t.listId === listId);
  for (const t of items) removeTaskInternal(t.id, false);
  const stored = loadStoredTaskLists();
  const next = stored.filter((l) => l.id !== listId);
  if (next.length !== stored.length) {
    saveStoredTaskLists(next);
    broadcastTaskListRemove(listId);
  }
}

/**
 * Setzt die Mitglieder einer Liste lokal und propagiert sie auf alle Items
 * der Liste. Bestehende Mitglieder-Stati an den Items bleiben erhalten —
 * neue Mitglieder werden mit `status: 'open'` hinzugefügt, entfernte Listen-
 * Mitglieder verlassen auch die Items, und eine nicht mehr geteilte Liste
 * macht ihre Items wieder privat (2944 e8). Liefert die aktualisierte Liste.
 */
export function setListMembers(
  listId: string,
  members: TaskListInvitedMember[],
): TaskList | undefined {
  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === listId);
  if (idx < 0) return undefined;
  const prevMembers = stored[idx].invitedMembers ?? [];
  const stamp = nowIso();
  const nextMeta: StoredTaskList = {
    ...stored[idx],
    invitedMembers: members.length > 0 ? members : undefined,
    updatedAt: stamp,
  };
  stored[idx] = nextMeta;
  saveStoredTaskLists(stored);
  broadcastTaskListUpsert(nextMeta, 'update');

  // Rausgeworfene Mitglieder (817b): wer vorher drin war und jetzt nicht mehr,
  // bekommt einen `task_list_invite_revoke` (origin `removed`) — bei ihm
  // erscheint der Behalten/Löschen-Banner. Eigene Geräte zählen nicht als
  // rausgeworfen (Konto-Sync). Nur der Ersteller wirft raus (Guard im Dispatch).
  const me = loadIdentity();
  const myIds = new Set<string>([me?.deviceId ?? "", ...ownDeviceIds()]); // 3301 (H5c): profiles too
  const newIds = new Set(members.map((m) => m.deviceId));
  const removed = prevMembers
    .map((m) => m.deviceId)
    .filter((d) => d && !newIds.has(d) && !myIds.has(d));
  if (removed.length > 0) dispatchListRevokeMessages(nextMeta, "removed", removed);

  // 2944 (e8): who left the LIST leaves its items too. Until 2944 the removed
  // member stayed on every item — my next edit or tick of an item went on
  // reaching them, and a removed member's kept copy was shared again by it.
  // Leaving the list un-shared takes every former list member out.
  const leftIds = new Set(removed);
  const listShared = members.some((m) => !myIds.has(m.deviceId));
  const tasks = loadTasks();
  let mutated = false;
  for (const t of tasks) {
    if (t.listId !== listId) continue;
    const memberMap = new Map<string, TaskInvitedMember>();
    for (const m of t.invitedMembers ?? []) {
      if (leftIds.has(m.deviceId)) { mutated = true; t.updatedAt = stamp; continue; }
      memberMap.set(m.deviceId, m);
    }
    if (!listShared) {
      // The list is not shared any more (only my own account left on it) → its
      // items are private again, as `removeTaskList` does for a deleted shared
      // list.
      if ((t.invitedMembers ?? []).some((m) => !myIds.has(m.deviceId))) {
        delete t.invitedMembers;
        delete t.invitedBy;
        delete t.requiresApproval;
        t.updatedAt = stamp;
        mutated = true;
      }
      continue;
    }
    for (const lm of members) {
      if (!memberMap.has(lm.deviceId)) {
        memberMap.set(lm.deviceId, {
          deviceId: lm.deviceId,
          name: lm.name,
          status: 'open',
          updatedAt: stamp,
        });
      }
    }
    const nextMembers = Array.from(memberMap.values());
    const had = (t.invitedMembers ?? []).length;
    if (nextMembers.length !== had || t.updatedAt === stamp) {
      t.invitedMembers = nextMembers;
      t.updatedAt = stamp;
      mutated = true;
    }
  }
  if (mutated) {
    saveTasks(tasks);
    for (const t of tasks) {
      if (t.listId === listId) broadcastTaskUpsert(t, 'update');
    }
  }
  return { ...nextMeta, items: tasks.filter((t) => t.listId === listId) };
}

/**
 * Speichert eine empfangene eingeladene Liste lokal. Neben den Listen-Metadaten
 * werden auch die im Paket mitreisenden Bestands-Items (`incoming.items`) lokal
 * materialisiert — jedes Item läuft durch `applyReceivedInvite` (LWW-Merge,
 * eigener Mitglieder-Eintrag mit `status: 'open'`, `invitedBy`). Damit erreicht
 * ein neu eingeladenes Mitglied auch die bereits VOR dem Teilen angelegten
 * Einträge; nach dem Teilen angelegte Items kommen weiterhin als separates
 * `task_invite`. Beides merged via LWW pro Item.
 *
 * Das Listen-`invitedBy` kommt anders als beim Item vom Absender: eine selbst
 * angelegte Liste trägt lokal nie ein `invitedBy` (`addTaskList`), der Payload
 * kann es also nicht liefern. Das ist unkritisch, weil nur der Listen-Eigentümer
 * überhaupt Listen-Invites senden darf (Guard in `DayView.handleUpdateList`) —
 * der Absender IST hier der Eigentümer. Items dagegen reisen durch fremde Hand
 * und tragen ihren Urheber deshalb selbst (siehe `applyReceivedInvite`).
 * Gesetzt wird das Listen-`invitedBy` nur beim ERST-Empfang; bei einer
 * etablierten Liste bleibt es stabil (auch leer = selbst angelegt) — der
 * UI-Guard bindet manipulierte Clients nicht, ein Mitglied könnte sonst per
 * Re-Invite das Listen-Eigentum beim Empfänger auf sich drehen.
 */
export function applyReceivedListInvite(
  incoming: TaskList,
  myDeviceId: string,
  myName: ShareableName,
  senderDeviceId: string,
  /**
   * Gehört der (kanal-gebundene) Absender zum Konto des übergebenen Urhebers?
   * Steuert (2944 e7) auch, ob Titel und Mitglieder einer ETABLIERTEN Liste
   * übernommen werden (nur vom gespeicherten Listen-Eigentümer), und pro Item
   * die `senderIsOwner`-Feststellung für den LWW-Merge:
   * nur das etablierte Urheber-Konto darf das Item-Eigentum ABGEBEN (so heilt
   * ein früher auf den Listen-Eigentümer gekippter Bestand beim nächsten
   * Listen-Edit), niemand darf es an sich reißen. Default `false` (sicher).
   */
  senderIsOwnerOf: (ownerRef: string) => boolean = () => false,
): TaskList | undefined {
  // Wiederbelebungs-Schutz analog `applyReceivedInvite`: eine hier gelöschte
  // Liste darf ein nachzügelnder Invite mit altem Stand nicht zurückbringen.
  const incomingListTs = incoming.updatedAt ? Date.parse(incoming.updatedAt) || 0 : 0;
  if (isResurrection(POT_TASK_LIST, incoming.id, incomingListTs)) return undefined;
  clearTombstone(POT_TASK_LIST, incoming.id);

  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === incoming.id);
  const members = (incoming.invitedMembers ?? []).slice();
  // My row account-wide (2944 e5): the list may carry me under my other
  // device's id — a second row for me would be a duplicate member.
  const myListIds = new Set<string>([myDeviceId, ...ownDeviceIds()]);
  if (!members.some((m) => myListIds.has(m.deviceId))) {
    members.push({ deviceId: myDeviceId, name: NO_NAME, role: 'editor' });
  }
  const meta: StoredTaskList = {
    id: incoming.id,
    title: incoming.title,
    createdAt: incoming.createdAt,
    updatedAt: incoming.updatedAt ?? nowIso(),
    invitedMembers: members,
    invitedBy: idx >= 0 ? stored[idx].invitedBy : senderDeviceId,
  };
  // 3005x: the identity the list arrived under (first receipt only, see `applyReceivedInvite`).
  const listArrivedAs = idx >= 0 ? arrivedAsOf(stored[idx]) : myDeviceId;
  if (listArrivedAs) (meta as StoredTaskList & ArrivedItem).arrivedAs = listArrivedAs;
  // Bestands-Items materialisieren — unabhängig vom Metadaten-LWW-Ausgang, da
  // jedes Item separat via LWW merged. Items tragen ihre `listId` bereits. Der
  // Listen-Eigentümer ist NICHT zwangsläufig der Urheber der Items: Mitglieder
  // dürfen eigene Items anlegen, und die reisen in diesem Paket mit. Den Urheber
  // liest `applyReceivedInvite` deshalb am Item selbst, der Absender ist dort nur
  // Fallback. `senderIsOwner` wird pro Item gegen den ETABLIERTEN Urheber
  // festgestellt (analog `handleTaskInvite`) — so heilt ein gekippter Bestand
  // (etablierter Urheber = Absender gibt ab), ohne dass ein fremdes Mitglied
  // das Eigentum per Listen-Paket an sich drehen kann.
  for (const item of incoming.items ?? []) {
    if (item.listId !== incoming.id) continue;
    const ownerRef = establishedTaskOwner(item.id, item.invitedBy, myDeviceId);
    applyReceivedInvite(item, myDeviceId, myName, senderDeviceId, !!ownerRef && senderIsOwnerOf(ownerRef));
  }
  if (idx < 0) {
    stored.push(meta);
  } else {
    // The list's title and members are the OWNER's (2944 e7): on an established
    // list they change only from the line of the stored owner's account — a
    // self-made list (no `invitedBy`) is mine, so only my own devices. Until
    // 2944 any member's newer list invite replaced both: a member added a
    // stranger, and the owner's next item went to the stranger too. Items
    // above are not affected — each carries its own author.
    const ownerRef = stored[idx].invitedBy ?? myDeviceId;
    const existingTs = stored[idx].updatedAt ? Date.parse(stored[idx].updatedAt!) : 0;
    const incomingTs = meta.updatedAt ? Date.parse(meta.updatedAt) : 0;
    if (!senderIsOwnerOf(ownerRef) || existingTs >= incomingTs) {
      return { ...stored[idx], items: loadTasks().filter((t) => t.listId === meta.id) };
    }
    stored[idx] = meta;
  }
  saveStoredTaskLists(stored);
  return { ...meta, items: loadTasks().filter((t) => t.listId === meta.id) };
}
