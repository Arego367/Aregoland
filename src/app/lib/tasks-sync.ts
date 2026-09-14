/**
 * Tasks-Sync — Registrierung der Töpfe `task` und `task_list` am gemeinsamen
 * Daten-Verteiler (sync-engine.ts).
 *
 * Töpfe (beide in localStorage, gleicher Browser-Origin):
 *  - `aregoland_tasks`       — Task[]  (flach, mit optionalem `listId`-Verweis)
 *  - `aregoland_task_lists`  — TaskListSync[]  (Metadaten ohne items)
 *
 * LWW-Merge, Lösch-Notizen, Voll-/Delta-Abgleich: zentral in der Engine.
 * Hiesiger Sonderfall (Nach-Abgleich-Haken): die SW-Task-Nudges/-Reminder
 * werden nach jeder übernommenen Fern-Änderung lokal nachgezogen, damit
 * Push-Erinnerungen auf jedem Gerät korrekt feuern. Der Service Worker
 * dedupliziert über `tag: reminder-task:${taskId}:${dayKey}`.
 */

import type { Task, TaskList } from "@/app/types";
import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { logDiag } from "@/app/lib/diagnostics";
import {
  scheduleTaskNudge,
  cancelTaskNudge,
  scheduleTaskReminder,
  cancelTaskReminder,
} from "@/app/lib/reminder-scheduler";
import { isResurrection } from "@/app/lib/device-sync-tombstones";
import { readLocal, writeLocal, type LocalKey, localKey } from "@/app/lib/local-store";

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

/** Vergleicht zwei `updatedAt`-Werte. Fehlend → epoch (= verliert immer). */
function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function safeRead<T>(key: string): T[] {
  try {
    const raw = readLocal(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(key: LocalKey, list: unknown): void {
  writeLocal(key, JSON.stringify(list));
}

// ── UI-Reaktivitäts-Events (gleiche Tags wie tasks.ts feuert) ────────────────

function notifyTasks() { dispatch("aregoland-tasks-changed"); }
function notifyTaskLists() { dispatch("aregoland-task-lists-changed"); }

function dispatch(name: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── internalSave* / internalRemove* (LWW, kein Re-Broadcast) ─────────────────

/** True, wenn die lokale Liste durch diesen Aufruf verändert wurde. */
export function internalSaveTask(task: Task): boolean {
  if (isResurrection(POT_TASK, task.id, ts(task.updatedAt))) return false;
  const all = safeRead<Task>(TASKS_KEY);
  const idx = all.findIndex((t) => t.id === task.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(task.updatedAt)) return false;
    all[idx] = task;
  } else {
    all.push(task);
  }
  safeWrite(TASKS_KEY, all);
  notifyTasks();
  return true;
}

export function internalRemoveTask(taskId: string): boolean {
  const all = safeRead<Task>(TASKS_KEY);
  const filtered = all.filter((t) => t.id !== taskId);
  if (filtered.length === all.length) return false;
  safeWrite(TASKS_KEY, filtered);
  notifyTasks();
  return true;
}

export function internalSaveTaskList(list: TaskListSync): boolean {
  if (isResurrection(POT_TASK_LIST, list.id, ts(list.updatedAt))) return false;
  const all = safeRead<TaskListSync>(TASK_LISTS_KEY);
  const idx = all.findIndex((l) => l.id === list.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(list.updatedAt)) return false;
    all[idx] = list;
  } else {
    all.push(list);
  }
  safeWrite(TASK_LISTS_KEY, all);
  notifyTaskLists();
  return true;
}

export function internalRemoveTaskList(listId: string): boolean {
  const all = safeRead<TaskListSync>(TASK_LISTS_KEY);
  const filtered = all.filter((l) => l.id !== listId);
  if (filtered.length === all.length) return false;
  safeWrite(TASK_LISTS_KEY, filtered);
  notifyTaskLists();
  return true;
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
  if (task.status === 'open') {
    scheduleTaskNudge(task).catch(() => {});
  } else if (!task.recurrence) {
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
    applyUpsert: internalSaveTask,
    applyRemove: internalRemoveTask,
    readState: () => safeRead<Task>(TASKS_KEY),
    afterApply: (applied, removedIds) => {
      for (const t of applied) reconcileNudge(t);
      for (const id of removedIds) {
        cancelTaskNudge(id).catch(() => {});
        cancelTaskReminder(id).catch(() => {});
      }
    },
  });

  registerSyncPot<TaskListSync>({
    pot: POT_TASK_LIST,
    idOf: (l) => l.id,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: internalSaveTaskList,
    applyRemove: internalRemoveTaskList,
    readState: () => safeRead<TaskListSync>(TASK_LISTS_KEY),
  });
}
