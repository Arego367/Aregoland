/**
 * Tasks-Sync — Registrierung der Töpfe `task` und `task_list` am gemeinsamen
 * Daten-Verteiler (sync-engine.ts).
 *
 * Töpfe (beide in localStorage, gleicher Browser-Origin):
 *  - `aregoland_tasks`       — Task[]  (flach, mit optionalem `listId`-Verweis)
 *  - `aregoland_task_lists`  — TaskListSync[]  (Metadaten ohne items)
 *
 * Lösch-Notizen, Voll-/Delta-Abgleich: zentral in der Engine. Aufgaben mergen
 * seit 2944 nach Teilen statt als Ganzes (`mergeTaskReplicas`), Listen per LWW
 * — since 4100 in the core (part `sync`).
 * Hiesiger Sonderfall (Nach-Abgleich-Haken): die SW-Task-Nudges/-Reminder
 * werden nach jeder übernommenen Fern-Änderung lokal nachgezogen, damit
 * Push-Erinnerungen auf jedem Gerät korrekt feuern. Der Service Worker
 * dedupliziert über `tag: reminder-task:${taskId}:${dayKey}`.
 */

import type { Task, TaskList, TaskInvitedMember, TaskOccurrenceMark } from "@/app/types";
import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { logDiag } from "@/app/lib/diagnostics";
import {
  scheduleTaskNudge,
  cancelTaskNudge,
  scheduleTaskReminder,
  cancelTaskReminder,
} from "@/app/lib/reminder-scheduler";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { afterCards, askDay, callSync, removeAfterCards } from "@/app/lib/day-core";
import { cardsReady } from "@/app/lib/core/app-core";
import { deleteAttachmentsForGroup } from "@/app/lib/group-attachments";
import { readLocal, type LocalKey, localKey } from "@/app/lib/local-store";

/** TaskList ohne `items`-View-Feld auf der Wire (Wahrheit ist die flache Tasks-Liste). */
export type TaskListSync = Omit<TaskList, "items">;

// Topf-Namen (zugleich Lösch-Notiz-Töpfe). Exportiert, weil auch der
// Invite-Empfangspfad in `tasks.ts` gegen dieselben Notizen prüft.
export const POT_TASK = definePot<Task>("task");
export const POT_TASK_LIST = definePot<TaskListSync>("task_list");

// ── Storage Keys (gleiche Konstanten wie tasks.ts verwendet) ─────────────────

// Die Aufgaben-Schlüssel stehen HIER, beim Topf, der sie trägt (1685); `tasks.ts`
// holt sie von hier.
export const TASKS_KEY = localKey("aregoland_tasks", { travels: "pot", pot: "task" });
export const TASK_LISTS_KEY = localKey("aregoland_task_lists", { travels: "pot", pot: "task_list" });

// 2944 (e15): a store that cannot be read is not „empty". Before anything
// answers `[]` for it — and the next save writes that `[]` over the whole
// store — the unreadable text is put aside under its own key, once per
// different text. Recovery is by hand (diagnostics); nothing reads it back.
const TASKS_CORRUPT_KEY = localKey("aregoland_tasks_corrupt", {
  stays: "diagnostics",
  why: "Unreadable text of the task store, kept aside before the next save overwrites it — for recovery by hand on this device.",
});
const TASK_LISTS_CORRUPT_KEY = localKey("aregoland_task_lists_corrupt", {
  stays: "diagnostics",
  why: "Unreadable text of the task-list store, kept aside before the next save overwrites it — for recovery by hand on this device.",
});

// ── The core's part `sync` (4100) ───────────────────────────────────────────
//
// The store read with an unreadable text put aside, the replica merge (2944
// e9 — scalars by the newer task, `completedDates` / `snoozedDates` /
// `cancelledDates` per DATE over `occStamps`, `invitedMembers` per ENTRY,
// `cancelMarks` per key with the fields following them, 3300n), the lists by
// last-writer-wins and the removals run in the core
// (`core/src/cards/day/sync.rs`). Concurrent multi-tap on the SAME date of two
// devices stays last-write-wins on that date (a counter per device would be a
// new data shape). The web hands in the deletion note and replays the change
// events and the diagnostics line.

void TASKS_CORRUPT_KEY;
void TASK_LISTS_CORRUPT_KEY;

function tasksSyncCall<T>(act: boolean, q: string, args: Record<string, unknown>): T {
  const { ret, fx } = callSync<T>(act, q, args);
  for (const e of fx) {
    if (e.e === "changed") dispatch(e.pot === "task" ? "aregoland-tasks-changed" : "aregoland-task-lists-changed");
    else if (e.e === "unreadable") logDiag("day", "task store unreadable", `key=${e.key} chars=${e.chars}`);
  }
  return ret;
}

/** Puts the unreadable raw text of a task store aside (see above). */
export function keepCorruptTaskStore(key: string, raw: string): void {
  tasksSyncCall<void>(true, "keepCorrupt", { key, raw });
}

/**
 * Reads one of the two task stores as an array. Unreadable (bad JSON, not an
 * array) → the raw text is kept aside first ({@link keepCorruptTaskStore}),
 * then `[]`. Another key reads `[]`.
 */
export function readTaskStore<T>(key: string): T[] {
  return tasksSyncCall<T[]>(false, "taskStore", { key });
}

/**
 * The pots' state for the snapshot: through the core once it stands, before
 * that the plain parse (nothing is written there, nothing is put aside).
 */
function stateOf<T>(key: LocalKey): T[] {
  if (cardsReady()) return readTaskStore<T>(key);
  try {
    const parsed: unknown = JSON.parse(readLocal(key) ?? "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** Per-key LWW of two per-occurrence mark maps (2944 e6). */
export function mergeOccurrenceMarks(
  a?: Record<string, TaskOccurrenceMark>,
  b?: Record<string, TaskOccurrenceMark>,
): Record<string, TaskOccurrenceMark> | undefined {
  return tasksSyncCall<Record<string, TaskOccurrenceMark> | undefined>(false, "marksMerge", { a, b });
}

/**
 * Two replicas of ONE member entry (same device id): the entry with the newer
 * `updatedAt` carries the wholesale part (status, name, single-slot report);
 * the per-occurrence maps merge per key. A pending report the newer entry does
 * not carry only survives when it was made AFTER that entry was written — a
 * report the newer side already decided on (and so removed) stays removed.
 */
export function mergeMemberReplicas(x: TaskInvitedMember, y: TaskInvitedMember): TaskInvitedMember {
  return tasksSyncCall<TaskInvitedMember>(false, "memberMerge", { x, y });
}

/** The merge of two replicas of one task (see the block comment above). */
export function mergeTaskReplicas(local: Task, incoming: Task): Task {
  return tasksSyncCall<Task>(false, "taskMerge", { local, incoming });
}

// ── UI-Reaktivitäts-Events (gleiche Tags wie tasks.ts feuert) ────────────────

function dispatch(name: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── internalSave* / internalRemove* (LWW, kein Re-Broadcast) ─────────────────

/** True, wenn die lokale Liste durch diesen Aufruf verändert wurde. */
export function internalSaveTask(task: Task): boolean {
  // 2944 (e9): merged by parts, not whole-task LWW — see `mergeTaskReplicas`.
  // An older replica can still bring a date or a member entry this one lacks.
  return tasksSyncCall<boolean>(true, "taskSave", { rec: task, tomb: tombstonedAt(POT_TASK, task.id) });
}

export function internalRemoveTask(taskId: string): boolean {
  return tasksSyncCall<boolean>(true, "taskRemove", { id: taskId });
}

export function internalSaveTaskList(list: TaskListSync): boolean {
  return tasksSyncCall<boolean>(true, "listSave", { rec: list, tomb: tombstonedAt(POT_TASK_LIST, list.id) });
}

export function internalRemoveTaskList(listId: string): boolean {
  return tasksSyncCall<boolean>(true, "listRemove", { id: listId });
}

// ── Broadcast-Helfer (Schreibseite — Aufrufer haben lokal schon gespeichert) ─

export function broadcastTaskUpsert(task: Task, mode: 'add' | 'update' = 'update'): void {
  syncUpsert(POT_TASK, task);
  logDiag("day", "task → devices", `mode=${mode}`);
}

export function broadcastTaskRemove(taskId: string): void {
  syncRemove(POT_TASK, taskId);
  logDiag("day", "task → devices", "mode=remove");
}

export function broadcastTaskListUpsert(list: TaskList | TaskListSync, _mode: 'add' | 'update' = 'update'): void {
  const { items: _items, ...meta } = list as TaskList;
  syncUpsert(POT_TASK_LIST, meta as TaskListSync);
}

export function broadcastTaskListRemove(listId: string): void {
  syncRemove(POT_TASK_LIST, listId);
}

// ── Nach-Abgleich-Haken: SW-Nudges/-Reminder nachziehen ──────────────────────

function reconcileNudge(task: Task) {
  // Snooze/Done sollen den Push abbestellen, offene Tasks bekommen einen frischen Plan.
  // scheduleTaskNudge ruft intern erst cancelTaskNudge — daher idempotent für Updates.
  // 4460au: which of the two is the core's (`task_messages.rs`).
  const nudge = askDay<"schedule" | "cancel" | "keep">("taskinvites", "nudge", { task });
  if (nudge === "schedule") {
    scheduleTaskNudge(task).catch(() => {});
  } else if (nudge === "cancel") {
    cancelTaskNudge(task.id).catch(() => {});
  }
  // Echter Reminder: Reschedule für jeden Empfangs-Update, sodass
  // `reminder`/`recurrence`-Edits anderer Geräte hier korrekt feuern.
  scheduleTaskReminder(task).catch(() => {});
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────

let tasksSyncWired = false;

export function initTasksSync(): void {
  if (tasksSyncWired) return;
  tasksSyncWired = true;

  registerSyncPot<Task>({
    pot: POT_TASK,
    idOf: (t) => t.id,
    updatedAtOf: (t) => t.updatedAt ?? "",
    applyUpsert: afterCards(internalSaveTask),
    applyRemove: removeAfterCards(internalRemoveTask),
    readState: () => stateOf<Task>(TASKS_KEY),
    afterApply: (applied, removedIds) => {
      // The stored task is the merge (2944 e9), not necessarily the replica
      // that came in — schedule from what is stored.
      const stored = applied.length ? readTaskStore<Task>(TASKS_KEY) : [];
      for (const t of applied) reconcileNudge(stored.find((s) => s.id === t.id) ?? t);
      for (const id of removedIds) {
        cancelTaskNudge(id).catch(() => {});
        cancelTaskReminder(id).catch(() => {});
        // Approval proof photos of the task (group = task id) go with it on
        // this device too (2944 e12; the deleting device does it in tasks.ts).
        void deleteAttachmentsForGroup(id).catch(() => {});
      }
    },
  });

  registerSyncPot<TaskListSync>({
    pot: POT_TASK_LIST,
    idOf: (l) => l.id,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: afterCards(internalSaveTaskList),
    applyRemove: removeAfterCards(internalRemoveTaskList),
    readState: () => stateOf<TaskListSync>(TASK_LISTS_KEY),
  });
}
