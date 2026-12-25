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
 * (`members.rs`), since 3897r what other members send — task and list
 * invites, withdrawals, keep or delete, a leave, the list's members
 * (`received.rs`). `ownDeviceIds()` stays here (card 2's identity, the linked
 * devices, the profiles registry — the group call's ring gate reads it at
 * start) and is handed in, as are the distributor's deletion notes, which the
 * core answers back as `tombMark` / `tombClear`; `isInvitedTask` is a one-line
 * twin of the core's rule, asked per task in the views.
 */

import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import type { TaskCancelMark } from "@/app/types";
export { CANCEL_MARK_ONE_OFF } from "@/app/lib/task-cancel";
import type {
  Task,
  TaskReminder,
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
import { actDay, askDay, type DayPart } from "@/app/lib/day-core";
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
} from "@/app/lib/tasks-sync";
import {
  tombstonedAt,
  clearTombstone,
  markTombstone,
} from "@/app/lib/device-sync-tombstones";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { listIdentities } from "@/app/lib/identities/registry";
import { loadIdentity } from "@/app/auth/identity";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import type {
  TaskInviteRevokeMessage,
  TaskListInviteRevokeMessage,
  TaskInviteDeclineMessage, TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListItemStatusMessage,
  TaskApprovalDecisionMessage,
  TaskApprovalReportMessage,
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
  | { e: "unreadable"; key: string; chars: number }
  | { e: "tombMark"; pot: "task" | "task_list"; id: string; at: number }
  | { e: "tombClear"; pot: "task" | "task_list"; id: string }
  | { e: "viewers"; task: Task; to: string[] };
type TaskAnswer<T> = { need: TaskNeed[] } | { ret?: T; error?: string; fx?: TaskEffect[] };

function answerClock(clock: TaskClock, need: TaskNeed[], prove: (id: string) => boolean): void {
  for (const n of need) {
    if (n.k === "proven") {
      // Card 4's person index: is this device the line's person (proven)?
      clock.provens[n.t] = prove(n.t);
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
      case "tombMark": markTombstone(e.pot === "task" ? POT_TASK : POT_TASK_LIST, e.id, e.at); break;
      // 6659l: who only looks at my task is unknown to its members — I pass on what became of it.
      case "viewers": dispatchToViewers(e.task, e.to); break;
      case "tombClear": clearTombstone(e.pot === "task" ? POT_TASK : POT_TASK_LIST, e.id); break;
    }
  }
}

/**
 * One call of the core's task part, the platform's answers given until it
 * stops asking. A part that runs in the tasks' session (since 4027 the
 * widget, `day-widget.ts`) is asked the same way (`part`).
 */
function tasksCall<T>(act: boolean, q: string, args: Record<string, unknown>, prove?: (id: string) => boolean, part: DayPart = "tasks"): T {
  // Maps without a prototype: a stamp text `__proto__` (a peer's task can
  // carry one) is then a member like any other — on `{}` the assignment set
  // the prototype instead, the answer never reached the core, and the core
  // asked again for ever (4100).
  const map = () => Object.create(null) as Record<string, never>;
  const clock: TaskClock = { walls: map(), days: map(), parses: map(), provens: map() };
  const peer = (args.peer as string | null | undefined) ?? null;
  const proven = prove ?? ((id: string) => isSenderAccountProven(id, peer));
  for (;;) {
    const call = act ? actDay : askDay;
    const done = call<TaskAnswer<T>>(part, q, { ...args, clock });
    if ("need" in done) {
      answerClock(clock, done.need, proven);
      continue;
    }
    replayTaskEffects(done.fx);
    if (done.error !== undefined) throw new Error(done.error);
    return done.ret as T;
  }
}

const tasksAsk = <T>(q: string, args: Record<string, unknown> = {}): T => tasksCall<T>(false, q, args);
/** A question of part `taskinvites` (the messages of shared tasks, 4460au). */
const taskInvitesAsk = <T>(q: string, args: Record<string, unknown>): T => askDay<T>("taskinvites", q, args);

/** A question of a part that runs in the tasks' session (the widget, 4027). */
export function askInTaskSession<T>(part: DayPart, q: string, args: Record<string, unknown>): T {
  return tasksCall<T>(false, q, args, undefined, part);
}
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
 * 4477vh: whose pictures a shared task takes in (5.60) — its members and its
 * creator; `null` when the task is not here.
 */
export function taskPhotoSenders(id: string): string[] | null {
  return tasksAsk<string[] | null>("photoSenders", { id });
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

/** The members of a task its page may write (core `task_editor.rs` `FIELDS`). */
export type TaskPageFields = Partial<Omit<Task, "id" | "createdAt" | "updatedAt" | "status" | "dependsOn">> & {
  /** `null` = none any more. */
  dependsOn?: Task["dependsOn"] | null;
};

/**
 * A new task from the page's fields (4477qz, core `make`): what only stands
 * with a due date, a repetition or members goes with it; without a group of
 * its own it takes the one its list was made in.
 */
export function makeTask(patch: TaskPageFields): Task {
  return tasksActWithId<Task>("make", { patch });
}

/**
 * The page's fields onto a stored task (core `change`); an occurrence id
 * writes its series. A field not named stays, one named `undefined` goes.
 * `undefined` when the task is gone or its content is somebody else's (163b).
 */
export function changeTask(
  id: string,
  patch: TaskPageFields,
  myDeviceId: string | null | undefined,
  own: Iterable<string>,
): Task | undefined {
  return tasksAct<{ state: "saved" | "locked" | "gone"; task?: Task }>("change", {
    id, patch, myDeviceId: myDeviceId ?? undefined, own: [...own],
  }).task;
}

/** One row of „Erinnerung" on the task page (4894) without its key. */
export interface TaskReminderFields {
  choice: "due" | "day1" | "week1" | "custom" | "date";
  minutes: number;
  customN: number;
  customUnit: "days" | "weeks";
  date: string;
}

/** A stored rule as its row; without one the row a new task starts with (core `reminderRow`). */
export const taskReminderRow = (rule?: TaskReminder): TaskReminderFields => tasksAsk("reminderRow", { rule });

/** A row as the rule the task keeps (core `reminderRule`). */
export const taskReminderRule = (row: TaskReminderFields): TaskReminder => tasksAsk("reminderRule", { row });

/** What the task saves of its rows (core `reminderRules`). */
export const taskReminderRules = (
  rows: readonly TaskReminderFields[],
  hasDue: boolean,
): { reminders?: TaskReminder[]; reminder?: TaskReminder } => tasksAsk("reminderRules", { rows, hasDue });

/** The switches of „Weitere Angaben" on the task page (5267), each with what lies under it. */
export interface TaskSwitches {
  dueTimeOn: boolean;
  dueTime: string;
  priorityOn: boolean;
  priority: number;
  rises: boolean;
  multiOn: boolean;
  timesPerDay: number;
  timeBlockOn: boolean;
  timeBlockId: string;
  listOn: boolean;
  listId: string;
}

/**
 * Which switches a task opens with (4477sp, core `switches`): `raised` = the
 * priority missed days lifted it to, `waits` = it waits for a task or an
 * appointment. Without a task the ones of a new one, in the list `listId`.
 */
export const taskSwitches = (
  task?: Task | null,
  listId?: string,
): TaskSwitches & { raised?: number; waits: boolean } =>
  tasksAsk("switches", { task: task ?? undefined, listId, today: todayIso() });

/**
 * Whether „Für alle in der Gruppe sichtbar" opens on (4477vv, core
 * `visibleStart`); `left` = the group's people who do not get the task.
 */
export const taskVisibleStart = (task: Task | null | undefined, left: readonly string[]): boolean =>
  tasksAsk("visibleStart", { task: task ?? undefined, left });

/** „Abwechselnd erledigen" (5267x, core `turnsFor`): who starts and in which order it goes round. */
export const taskTurnsFor = (
  myDeviceId: string | undefined,
  includeSelf: boolean,
  people: readonly string[],
  first: string,
): { offered: boolean; first?: string; people: string[]; order: string[] } =>
  tasksAsk("turnsFor", { myDeviceId, includeSelf, people, first });

/** What the switches save (core `switchFields`): a switch turned off drops what stands under it. */
export const taskSwitchFields = (
  switches: TaskSwitches,
  hasDue: boolean,
  repeats: boolean,
): Pick<Task, "dueTime" | "priority" | "priorityEscalation" | "allowMultiTap" | "timesPerDay" | "timeBlockId" | "listId"> =>
  tasksAsk("switchFields", { switches, hasDue, repeats });

/**
 * One row of „Wartet auf …" on the task page (805, core `task_editor.rs`):
 * a task or list entry with its count or days, or an appointment, over once
 * it is past. `title` is the source's (none = it is gone).
 */
export type TaskWaitRow =
  | {
      kind: "task";
      sourceTaskId: string;
      mode: "COUNT" | "TIME";
      threshold: number;
      intervalDays: number;
      lastResolvedAt?: string;
      title?: string;
      listId?: string;
    }
  | { kind: "event"; sourceEventId: string; sourceEventDate?: string; title?: string; date?: string };

/**
 * What a stored task waits for, one row per source (core `waitRows`).
 * `allTasks` here and below = the tasks the page knows: a house's stand only
 * there, not in the store; undefined = the stored ones.
 */
export const taskWaitRows = (task: Task | null | undefined, allTasks: readonly Task[] | undefined, events?: readonly CalendarEvent[]): TaskWaitRow[] =>
  tasksAsk("waitRows", { task: task ?? undefined, allTasks, events });

/**
 * What the task `id` (none = a new one) can wait for, as rows to add (core
 * `waitChoices`): own tasks and entries that do not wait for it themselves
 * (2944 e14), then the appointments not over yet. Unsorted.
 */
export const taskWaitChoices = (
  id: string | undefined,
  allTasks: readonly Task[] | undefined,
  own: Iterable<string>,
  events?: readonly CalendarEvent[],
): TaskWaitRow[] => tasksAsk("waitChoices", { id, allTasks, own: [...own], events, localToday: localTodayIso() });

/**
 * The sub-tasks the page of `id` shows, the oldest first (5.49, core
 * `editing`); undefined where there can be none: a sub-task, a list entry.
 */
export function taskSubtasks(
  id: string,
  allTasks: readonly Task[] | undefined,
  myDeviceId: string | null | undefined,
  own: Iterable<string>,
): Task[] | undefined {
  const page = tasksAsk<{ holdsSubs?: boolean; subs?: Task[] } | undefined>("editing", { id, allTasks, myDeviceId: myDeviceId ?? undefined, own: [...own] });
  return page?.holdsSubs ? page.subs : undefined;
}

/** What the rows save as `dependsOn` (core `waitDeps`). */
export const taskWaitDeps = (rows: readonly TaskWaitRow[]): TaskDependency[] => tasksAsk("waitDeps", { rows });

/** Removes the task with its sub-tasks (5.34); an occurrence id ticks that occurrence instead. */
export function removeTask(id: string): void {
  removeTaskInternal(id, true);
}

/**
 * 6659: what deleting from a group's „Erledigt" may take. `item` stands there
 * because it is done for ME; deleting always takes the whole task.
 * - `one`: its own trash — never a day of my series that goes on (the later
 *   occurrences went with it for everybody); that series is deleted in its
 *   editor. Somebody else's series keeps the trash (6659s): a member has no
 *   editor, it is their only way out, and it takes the series from them alone.
 * - `all`: „Alle erledigten löschen" — never a series that goes on, and never
 *   a task I made that somebody else has still open: it would vanish from
 *   them undone. Where one person is enough nobody has it open any more.
 */
export function doneTaskDeletable(item: Task, master: Task, myDeviceId: string, own: Set<string> = ownDeviceIds()): { one: boolean; all: boolean } {
  const occ = parseTaskOccurrenceId(item.id);
  const theirs = isContentLockedFor(master, myDeviceId);
  if (occ && master.recurrence) {
    const from = new Date(`${occ.date}T00:00:00`);
    from.setDate(from.getDate() + 1);
    const to = new Date(from);
    to.setFullYear(to.getFullYear() + 2);
    if (expandTaskOccurrences([master], toDateStr(from), toDateStr(to)).length > 0) return { one: theirs, all: false };
  }
  if (item.cancelledAt || theirs || oneIsEnough(master)) return { one: true, all: true };
  const waiting = (master.invitedMembers ?? []).some((m) =>
    m.deviceId !== myDeviceId && !own.has(m.deviceId)
    && !(occ && m.approvedDates?.[occ.date]) && memberStatusOn(m, occ?.date) !== "done");
  return { one: true, all: !waiting };
}

function removeTaskInternal(id: string, notifyInvitees: boolean): void {
  tasksAct("remove", { id, notify: notifyInvitees });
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
  const me = loadIdentity();
  if (!me) return;
  // 4460au: who hears of it and how is the core's (part `taskinvites`,
  // `task_messages.rs`): nothing without members and viewers or for a task I
  // only looked at (4115t); the roles account-wide (3301 H5c: my devices and
  // profiles too); a recipient leaves as the member entry of their account;
  // the creator withdraws as the task's `invitedBy`. Stamping, naming, the
  // withdrawal's snapshot (2076) and sending stay here.
  const plan = taskInvitesAsk<
    | { way: "none" }
    | { way: "decline"; deviceId: string; name?: ShareableName; nameOf?: string; recipients: string[] }
    | { way: "revoke"; senderDeviceId: string; recipients: string[]; echo: { listId?: string; dueDate?: string; recurring: boolean; color?: Task["color"] } }
  >("removal", { task, me: me.deviceId, own: [...ownDeviceIds()] });
  if (plan.way === "decline") {
    const msg: TaskInviteDeclineMessage = {
      _t: "task_invite_decline",
      taskId: task.id,
      deviceId: plan.deviceId,
      // The member's name the task holds came in on the wire; read back from the core through `wireName`.
      name: "name" in plan ? wireName(plan.name) : ownShareableNameAs(plan.nameOf),
      updatedAt: nowIso(),
    };
    window.dispatchEvent(new CustomEvent("aregoland-send-task-invite-decline", {
      detail: { msg, recipientDeviceIds: plan.recipients },
    }));
  } else if (plan.way === "revoke") {
    const msg: TaskInviteRevokeMessage = {
      _t: "task_invite_revoke",
      taskId: task.id,
      senderDeviceId: plan.senderDeviceId,
      origin: "deleted",
      deletedAt: nowIso(),
    };
    noteWithdrawalEcho({
      object: "task",
      id: task.id,
      title: task.title,
      at: Date.now(),
      listId: plan.echo.listId,
      dueDate: plan.echo.dueDate,
      recurring: plan.echo.recurring,
      color: plan.echo.color,
      msg,
    });
    window.dispatchEvent(new CustomEvent("aregoland-send-task-invite-revoke", {
      detail: { msg, recipientDeviceIds: plan.recipients },
    }));
  }
}

/** Deleting this task asks somebody else whether to keep it: I made it, and it has other members or viewers. */
export function taskDeleteAsksOthers(task: Task): boolean {
  const me = loadIdentity()?.deviceId;
  if (!me) return false;
  const plan = taskInvitesAsk<{ way: string; recipients?: string[] }>("removal", { task, me, own: [...ownDeviceIds()] });
  return plan.way === "revoke" && !!plan.recipients?.length;
}

/** The task as it stands now to those who may only look at it (4115t), from its creator (6659l). */
function dispatchToViewers(task: Task, to: string[]): void {
  if (typeof window === "undefined" || !task.invitedBy) return;
  const msg: TaskInviteMessage = {
    _t: "task_invite",
    taskId: task.id,
    senderDeviceId: task.invitedBy,
    senderName: ownShareableNameAs(task.invitedBy),
    task,
    members: task.invitedMembers ?? [],
  };
  window.dispatchEvent(new CustomEvent("aregoland-send-task-invite", { detail: { msg, recipientDeviceIds: to } }));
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
  // 4460au: only the creator withdraws, never to my own devices — the core's
  // (`task_messages.rs`); the snapshot (2076) only for a deleted list.
  const plan = taskInvitesAsk<{ way: "none" } | { way: "revoke"; senderDeviceId: string; recipients: string[]; echo: boolean }>(
    "listRevoke", { list, origin, ids: recipientIds, me: me.deviceId, own: [...ownDeviceIds()] },
  );
  if (plan.way !== "revoke") return;
  const msg: TaskListInviteRevokeMessage = {
    _t: "task_list_invite_revoke",
    listId: list.id,
    senderDeviceId: plan.senderDeviceId,
    origin,
    deletedAt: nowIso(),
  };
  if (plan.echo) {
    noteWithdrawalEcho({ object: "task-list", id: list.id, title: list.title, at: Date.now(), msg });
  }
  window.dispatchEvent(new CustomEvent("aregoland-send-task-list-invite-revoke", {
    detail: { msg, recipientDeviceIds: plan.recipients },
  }));
}

// ── TaskLists CRUD ──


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
  patch: Partial<Pick<TaskList, "title" | "groupId" | "viewers">>,
): TaskList | undefined {
  return tasksAct<TaskList | undefined>("updateList", { id, patch });
}

/** Who writes: this device, the name others may read, every id of the person. */
export interface TaskSpeaker { deviceId: string | null | undefined; name: ShareableName; own: Iterable<string> }

/**
 * What the list page saves (4477vg, core `own_list.rs`): a new list (`id`
 * null) or a stored one, with its people (without me; `includeSelf: false` = I
 * only made it, 5.66), its group and its viewers (left out = as stored). `to` =
 * who gets it as an invitation; who was taken out gets the withdrawal here.
 * `gone` and `locked` (somebody else's) write nothing.
 */
export function saveTaskList(
  id: string | null,
  page: { title: string; groupId?: string; viewers?: string[]; members: { deviceId: string; name: ShareableName }[]; includeSelf?: boolean },
  me: TaskSpeaker,
): { state: "saved" | "gone" | "locked"; list?: TaskList; to: string[] } {
  return tasksActWithId("saveList", { id: id ?? undefined, ...page, myDeviceId: me.deviceId || undefined, name: me.name, own: [...me.own] });
}

/**
 * „+ Eintrag" (4477vg, core `own_list.rs`): the entry takes its list's people,
 * group and viewers. `to` = who gets it as an invitation. Nothing is written
 * on a list that is gone, only looked at or withdrawn.
 */
export function addListEntry(
  listId: string,
  title: string,
  me: TaskSpeaker,
): { state: "saved" | "gone" | "viewer" | "withdrawn"; task?: Task; to: string[] } {
  return tasksActWithId("addEntry", { listId, title, myDeviceId: me.deviceId || undefined, name: me.name, own: [...me.own] });
}

/**
 * What the task page saves (4477sw, core `own_task.rs`): a new task (`id`
 * null) or a stored one (an occurrence writes its series), with its people
 * (without me; left out = as stored) and those of its list. `includeSelf` left
 * out = as it was, else as in the list (5.66); `viewers` left out = as stored,
 * on a new task its list's (4115t). `to` = who gets it as an invitation,
 * `removed` = who is out now: they get the withdrawal, spoken by `owner`.
 * `gone` and `locked` (somebody else's) write nothing.
 */
export function saveTask(
  id: string | null,
  page: { patch: TaskPageFields; members?: { deviceId: string; name: ShareableName }[]; includeSelf?: boolean; viewers?: string[] },
  me: TaskSpeaker,
): { state: "saved" | "gone" | "locked"; task?: Task; to: string[]; removed?: string[]; owner?: string } {
  return tasksActWithId("saveTask", { id: id ?? undefined, ...page, myDeviceId: me.deviceId || undefined, name: me.name, own: [...me.own] });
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
 * views' render loops: change both together (3897b).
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

/** What `answerTask` did: nothing at all for `nothing`, `viewer`, `gone`; `report` = the caller asks for the report first (5.60). */
export type TaskAnswerState =
  | "done" | "open" | "snoozed" | "moved" | "calledOff" | "lifted" | "approved"
  | "report" | "reported" | "rejected" | "shared" | "nothing" | "viewer" | "gone";

/** One packet an own tap has to send, still without who speaks (`deviceId`, `name`). */
export type TaskAnswerPacket =
  | { way: "status"; to: string[]; msg: Omit<TaskStatusUpdateMessage, "_t" | "deviceId" | "name"> }
  | { way: "itemStatus"; to: string[]; msg: Omit<TaskListItemStatusMessage, "_t" | "deviceId" | "name"> }
  | { way: "decision"; to: string[]; msg: Omit<TaskApprovalDecisionMessage, "_t" | "senderDeviceId"> }
  | { way: "report"; to: string[]; msg: Omit<TaskApprovalReportMessage, "_t" | "deviceId" | "name"> }
  | { way: "invite"; to: string[]; msg: { taskId: string } };

/**
 * A person's own tap on a task, a sub-task, an entry or an occurrence
 * (4477uq, core `own_answer.rs`): „Erledigt", „Verschieben" (`until`),
 * „Absagen", „Wieder öffnen", and the report a confirmation task asks for
 * (5.60; `photo` = its proof), and its creator's word on `member`'s waiting
 * report (`approve`, `reject`; `nothing` when none waits any more). The core decides what it does on an own and on
 * a shared task, stores it, and names in `send` who has to hear of it. `task`
 * = the changed master, `day` = the occurrence a report is for.
 */
export function answerTask(
  what: "tick" | "putOff" | "callOff" | "reopen" | "report" | "approve" | "reject",
  id: string,
  me: { deviceId: string | null | undefined; name: ShareableName; own: Iterable<string> },
  until?: string,
  photo?: { attachmentId: string; mime: string },
  member?: string,
): { state: TaskAnswerState; task?: Task; day?: string; send: TaskAnswerPacket[] } {
  return tasksAct("answer", {
    what, id, until, myDeviceId: me.deviceId || undefined, name: me.name, own: [...me.own], at: nowIso(), photo, member,
    today: todayIso(), localToday: localTodayIso(),
  });
}

/** A member's reported done that waits for me, the task's creator (5.60). */
export interface WaitingReport {
  id: string;
  name?: ShareableName;
  /** When it was reported. */
  at: string;
  /** Its photo as proof, when it has one. */
  attachmentId?: string;
}

/** The reports on `task` I have to check, of a series those of `day` (4477wx, core `waiting_reports`). */
export function waitingReports(task: Task, day: string, me: { deviceId: string; own: Iterable<string> }): WaitingReport[] {
  // Most tasks need no confirmation: nothing to ask then.
  if (!task.requiresApproval) return [];
  return tasksAsk<WaitingReport[]>("reports", { task, day, myDeviceId: me.deviceId || undefined, own: [...me.own] });
}

let putOffDaysOf: { day: string; days: { tomorrow: string; weekend: string; nextWeek: string } } | null = null;

/** The three days „Verschieben" offers from the shown day (core `putOffDays`); the last answer is kept, every row asks. */
export function putOffDays(day: string): { tomorrow: string; weekend: string; nextWeek: string } {
  if (putOffDaysOf?.day !== day) putOffDaysOf = { day, days: tasksAsk("putOffDays", { day }) };
  return putOffDaysOf.days;
}

/**
 * A received „Absagen" / „Rückgängig" on a SHARED task (Aras 3300m, 3300n): the
 * call-off ends it for every member. Last write wins per key (`at`); an older
 * mark changes nothing. Returns the stored task when it changed.
 */
export function applyTaskCancelMark(taskId: string, key: string, mark: TaskCancelMark): Task | undefined {
  return tasksAct<Task | undefined>("cancelMark", { taskId, key, mark });
}

// ── Priorität (Aufgabe 803) ──────────────────────────────────────────────────

/**
 * Effektive Priorität: die gesetzte (1–10, fehlend 5), bei „mit Prio"
 * (`priorityEscalation`) einer Serie +1 je verpasstem Vorkommen seit der
 * letzten Erledigung, Deckel 10. Bei Vorkommen den MASTER übergeben.
 */
/**
 * 5267 „Wie oft am Tag" (card 0.1.119): the ticks a day needs to be done —
 * `timesPerDay` (≥ 2) while „Mehrmals am Tag erledigen" is on, else 1. The
 * same rule as the core's `ticks_needed` (core/src/cards/day/tasks.rs), which
 * decides the stored state; this one only tells the card how to show it.
 */
export function taskTicksNeeded(task: Pick<Task, "allowMultiTap" | "timesPerDay">): number {
  const n = task.timesPerDay;
  return task.allowMultiTap === true && typeof n === "number" && Number.isFinite(n) && n >= 2 ? Math.floor(n) : 1;
}

/**
 * 1155b / 5267: the card counts taps (the „2×" pill) — a series with
 * „Mehrmals am Tag erledigen", or a one-off task with „Wie oft am Tag".
 * Shared tasks never count (their state lives in each member's entry).
 * Kept on the web (4460au): a render-loop twin, asked per card while it
 * draws; the stored state is the core's `ticks_needed`.
 */
export function isMultiTapTask(master: Task): boolean {
  if (master.allowMultiTap !== true || (master.invitedMembers?.length ?? 0) > 0) return false;
  return !!master.recurrence || taskTicksNeeded(master) > 1;
}

/**
 * 5267w „Muss bis zu einer Uhrzeit erledigt sein" (card 0.1.119, Aras
 * 5267ai/am): a one-off task whose due day + „Bis" passed while it is not
 * done by those who do it (moved with „Verschieben": its new day). Only the
 * creator's card shows it („Nicht bis {Uhrzeit} erledigt"); nothing ends by
 * itself. The same rule as the core's `task_deadline` (reminders.rs), which
 * plans the creator's notice; a series gets the notice only (Q1111). Kept on
 * the web (4460au): a render-loop twin, asked per card while it draws.
 */
export function taskDeadlinePassed(task: Task, now: Date = new Date()): boolean {
  const bis = task.dueTime;
  if (!bis || !task.dueDate || task.recurrence || task.cancelledAt) return false;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(bis)) return false;
  const members = task.invitedMembers ?? [];
  const done = members.length > 0 && !oneIsEnough(task) ? members.every((m) => m.status === "done") : task.status === "done";
  if (done) return false;
  let day = task.dueDate;
  if (task.status === "snoozed" && task.snoozedUntil) {
    const moved = task.snoozedUntil.slice(0, 10);
    if (moved > day) day = moved;
  }
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = bis.split(":").map(Number);
  const at = new Date(y, m - 1, d, h, mi).getTime();
  return Number.isFinite(at) && now.getTime() >= at;
}

/**
 * 5267x „Abwechselnd erledigen": who is up on `date` (an occurrence's day),
 * who comes after, and whether the one up did that day — the core's `turn`
 * (members.rs), computed from the done marks every member already holds.
 * `null` for a task not taken in turns.
 */
export function taskTurn(task: Task, date: string): { up: string; next: string; done: boolean } | null {
  if (!task.turns?.order?.length || !task.recurrence) return null;
  const got = tasksAsk<{ up?: string; next?: string; done?: boolean } | null>("turn", { task, date });
  return got?.up && got.next ? { up: got.up, next: got.next, done: got.done === true } : null;
}

/** Is one person's done enough for this task (6659l)? Twin of the core's `one_enough` (`task_together.rs`), asked per task while drawing. */
export function oneIsEnough(task: Task): boolean {
  return task.oneEnough === true && !!task.invitedMembers?.length && !((task.turns?.order?.length ?? 0) >= 2);
}

/**
 * Who else of the group did this task, or its series' day `date` — the note
 * „… hat erledigt" (6659l, the core's `done_by`), the first one first.
 */
export function taskDoneBy(task: Task, date: string | undefined, me: { deviceId: string; own: Iterable<string> }): { id: string; name: ShareableName }[] {
  if (!task.groupId || (task.invitedMembers?.length ?? 0) < 2) return [];
  return tasksAsk("doneBy", { task, date, myDeviceId: me.deviceId || undefined, own: [...me.own] });
}

export function effectiveTaskPriority(task: Task, today: string = todayIso()): number {
  return tasksAsk<number>("priority", { task, today });
}

/**
 * One row of the cards „Aufgaben" and „Listen" of the view „Tag": the item (a
 * series' occurrence as `master@date`), my own state on it, whether it is
 * finished for the card, whether no trigger holds it back, and whether I take
 * part in it (the group stage „Nur meine").
 */
export interface DayTaskRow {
  item: Task;
  status: TaskStatus;
  finished: boolean;
  visible: boolean;
  takesPart: boolean;
}

/**
 * What stands on a day in Alltag and in which order, or in a list with
 * `listId` — the core's `day_rows.rs` (4477rk), read by the native app too.
 */
export function dayTaskRows(args: { allTasks: Task[]; day: string; today: string; myDeviceId: string; own: Set<string>; listId?: string }): DayTaskRow[] {
  return tasksAsk<DayTaskRow[]>("dayRows", { ...args, own: [...args.own], localToday: localTodayIso() });
}

/** One house as {@link houseTaskRows} reads it: its stage in Alltag, its tasks (mine, all) and this device's own choices per task id. */
export interface HouseTasksIn {
  id: string;
  stage: string;
  mine: Array<{ id: string; status: string }>;
  all: Array<{ id: string; status: string }>;
  own: Record<string, { listId?: string; timeBlockId?: string; dependsOn?: TaskDependency[] }>;
}

/**
 * Which tasks of my houses stand in Alltag and where: in „Aufgaben" under the
 * house, or with `listId` in that list's card — the core's `house_rows`
 * (4477rd), read by the native app too.
 */
export function houseTaskRows(args: { houses: HouseTasksIn[]; allTasks: Task[]; lists: Array<{ id: string }>; day: string; events: CalendarEvent[] }): Array<{ house: string; id: string; listId?: string; timeBlockId?: string }> {
  return tasksAsk("houseRows", { ...args, localToday: localTodayIso() });
}

/** What a held-back task still waits for, one part per open trigger (`day_rows.rs` `waiting_on`). */
export type WaitingPart =
  | { k: "event"; title: string; date: string }
  | { k: "days" | "times"; title: string; count: number }
  | { k: "task"; title: string };

export function taskWaitingOn(task: Task, allTasks: Task[], today: string, events: CalendarEvent[]): WaitingPart[] {
  if ((task as { dependsOn?: unknown }).dependsOn == null) return [];
  return tasksAsk<WaitingPart[]>("waitingOn", { task, allTasks, today, events, localToday: localTodayIso() });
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
 * unabhängig davon, ob ich Sender oder Empfänger bin. Kept on the web
 * (4460au): a render-loop twin of the core's `is_invited`.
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
 * an older version, or before the task became a series (no `occurrences` map),
 * answers with its task-wide `status` for the day of its stamp only (6659).
 */
export function memberStatusOn(member: TaskInvitedMember, date?: string): TaskStatus {
  return tasksAsk<TaskStatus>("memberOn", { member, date });
}

/**
 * Merged einen via P2P empfangenen Status-Update eines Mitglieds in den lokalen
 * Task. LWW gegen den bestehenden `updatedAt`-Stempel im Mitglieder-Eintrag.
 *
 * The entry is found per PERSON (the core's `answerers`, 1967a) and keeps the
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
 * `everyone` (6659l): an „open" of a task where one person is enough opens it
 * for everybody.
 *
 * Liefert true, wenn ein Update angewendet wurde.
 */
export function applyRemoteMemberStatus(
  taskId: string,
  member: TaskInvitedMember,
  transportPeerId: string | null,
  occDate?: string,
  snoozedUntil?: string,
  everyone?: boolean,
): boolean {
  // The answering PERSON's entries, proven on THIS line (1967a): the core asks
  // card 4's index per entry; an unknown sender joins only from the task's list.
  return tasksAct<boolean>("remoteStatus", { taskId, member, peer: transportPeerId, occDate, snoozedUntil, everyone });
}

// ── Freigabe-Aufgaben (5.60): melden → bestätigen/ablehnen ───────────────────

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
 * The reporting member is found per PERSON (the core's `answerers`, 1967a).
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

/**
 * 3005: die Pro-Vorkommen-Marken eines EMPFANGENEN Mitglieds-Eintrags, auf ihre
 * Form geprüft. Ungeprüft lag eine Marke `null` (oder ein Text statt einer Map)
 * im Speicher, reiste per Geräte-Sync weiter, und der Abgleich
 * (`mergeOccurrenceMarks`: `v.updatedAt`) brach dort ab. Eine kaputte Marke
 * fällt weg, die heilen bleiben; nichts Heiles übrig → `undefined`.
 */
export function sanitizeOccurrenceMarks(raw: unknown): Record<string, TaskOccurrenceMark> | undefined {
  return tasksAsk("sanitizeMarks", { raw });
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
  /**
   * 4115t: it came to me as a group member who may only look at it — no
   * entry of my own, the task keeps the mark `viewer`.
   */
  viewer = false,
): Task | undefined {
  return tasksAct<Task | undefined>("receivedInvite", {
    incoming, myDeviceId, myName, senderDeviceId, senderIsOwner, own: [...ownDeviceIds()],
    tomb: tombstonedAt(POT_TASK, incoming.id),
    ...(viewer ? { viewer: true } : {}),
  });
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
  return tasksAsk("establishedOwner", { taskId, claimedOwner, myDeviceId });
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
  return tasksAct<boolean>("inviteRevoke", { taskId, peer: transportPeerId, origin, deletedAtMs });
}

/**
 * „Behalten" auf einer zurückgezogenen Aufgabe (817g): die Aufgabe wird zur
 * eigenen, ENTKOPPELTEN Kopie — `invitedMembers`/`invitedBy`/`requiresApproval`
 * (alles Teilungs-Zustand) fallen weg, der `revoked`-Banner verschwindet. Kein
 * Tombstone. Synct auf die eigenen Geräte.
 */
export function keepRevokedTask(taskId: string): void {
  tasksAct("keepRevoked", { taskId });
}

/**
 * „Löschen" auf einer zurückgezogenen Aufgabe (817g): lokal weg, mit Tombstone
 * (`POT_TASK`) gegen einen nachzügelnden Invite. Kein Mitglieder-Signal (der
 * Ersteller weiß bereits Bescheid); die eigenen Geräte ziehen still mit
 * (`removeTaskInternal` → `broadcastTaskRemove`).
 */
export function deleteRevokedTask(taskId: string): void {
  tasksAct("deleteRevoked", { taskId });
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
 * WHO LEFT is the person, not the device (the core's `answerers`, 1967a) — so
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
): DeclineApplied {
  return tasksAct<DeclineApplied>("inviteDecline", {
    taskId, deviceId, updatedAt, peer: transportPeerId, me: loadIdentity()?.deviceId ?? "", own: [...ownDeviceIds()],
    tomb: tombstonedAt(POT_TASK, taskId),
  });
}

/**
 * What a leave found (5314, the core's `invite_decline`): `applied` — her
 * entries went now; `already` — none stands (an earlier leave went); `stale` —
 * a fresher entry of hers stands; `gone` — the task was deleted here (its
 * deletion note stands); `absent` — no task and no note, it may still arrive.
 */
export type DeclineApplied = "applied" | "already" | "stale" | "gone" | "absent";

/**
 * Liest den etablierten Eigentümer einer lokalen geteilten Liste (817b) —
 * `undefined` bei fehlendem lokalem Treffer ODER bei einer selbst angelegten
 * (nicht eingeladenen) Liste. Der Aufrufer (`handleTaskListInviteRevoke`) prüft
 * damit konto-gebunden, ob ein eintreffender Rückzug wirklich vom Ersteller kommt
 * — der Empfänger speichert nur ein einzelnes Eigentümer-Gerät (`invitedBy`), der
 * Rückzug kann aber von jedem verknüpften Gerät desselben Kontos kommen.
 */
export function getTaskListOwner(listId: string): string | undefined {
  return tasksAsk("listOwner", { listId });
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
  return tasksAct<boolean>("listInviteRevoke", { listId, origin, deletedAtMs });
}

/**
 * „Behalten" auf einer zurückgezogenen Liste (817b): die Liste wird zur eigenen,
 * ENTKOPPELTEN Kopie — Listen- und Item-Teilung (`invitedMembers`/`invitedBy`)
 * fallen weg, der `revoked`-Banner verschwindet. Kein Tombstone (ich will die
 * Liste ja behalten). Die Änderung synct auf die eigenen Geräte.
 */
export function keepRevokedList(listId: string): void {
  tasksAct("keepRevokedList", { listId });
}

/**
 * „Löschen" auf einer zurückgezogenen Liste (817b): Liste UND ihre Items lokal
 * weg. Jede Entfernung setzt über den Geräte-Sync (`syncRemove`) eine Lösch-Notiz
 * (Tombstone), sodass ein nachzügelnder Invite die Liste/Items nicht wiederbelebt.
 * Kein Mitglieder-Signal — der Ersteller weiß bereits Bescheid (er hat gelöscht /
 * mich entfernt); die eigenen Geräte ziehen über den Geräte-Sync still mit.
 */
export function deleteRevokedList(listId: string): void {
  tasksAct("deleteRevokedList", { listId });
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
  return tasksAct<TaskList | undefined>("setListMembers", {
    listId, members, me: loadIdentity()?.deviceId ?? "", own: [...ownDeviceIds()],
  });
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
  /** 4115t: only to look at — as at {@link applyReceivedInvite}, items too. */
  viewer = false,
): TaskList | undefined {
  const tombs: Record<string, number> = {};
  for (const item of (incoming.items as Array<Task | null> | undefined) ?? []) tombs[String(item?.id)] = tombstonedAt(POT_TASK, item?.id as string);
  return tasksCall<TaskList | undefined>(true, "receivedListInvite", {
    incoming, myDeviceId, myName, senderDeviceId, own: [...ownDeviceIds()],
    tomb: tombstonedAt(POT_TASK_LIST, incoming.id), tombs,
    ...(viewer ? { viewer: true } : {}),
  }, senderIsOwnerOf);
}
