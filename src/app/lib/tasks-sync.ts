/**
 * Tasks-Sync — verteilt persönliche Tasks und TaskLists zwischen verknüpften
 * Geräten desselben EUDI-Hash über den `device-sync.ts`-Kanal (Tag-Modul Sub d,
 * Aufgabe 1086d). Pattern wie `calendar-sync.ts` (1079 / Welle C).
 *
 * Töpfe (alle in localStorage, gleicher Browser-Origin):
 *  - `aregoland_tasks`       — Task[]  (flach, mit optionalem `listId`-Verweis)
 *  - `aregoland_task_lists`  — TaskListSync[]  (Metadaten ohne items)
 *
 * Konfliktauflösung: Last-Write-Wins via `updatedAt`-Timestamp pro Datensatz.
 * Datensätze ohne `updatedAt` (Bestand) zählen als epoch und werden vom
 * synchronisierten Stand der anderen Geräte ersetzt sobald dieser eintrifft.
 *
 * Snapshot-Antwort: auf `request_snapshot` (von `device-sync.ts` beim Connect
 * eines neuen Geräts gefeuert) sendet jedes Gerät einen `tasks_snapshot` mit
 * beiden Töpfen — der Empfänger merged jedes Element via LWW.
 *
 * Nudge-Reconciliation: bei eintreffendem `task_*` werden die SW-Task-Nudges
 * lokal nachgezogen, damit Push-Reminders auf jedem Gerät korrekt feuern.
 * Service Worker dedupliziert über `tag: reminder-task:${taskId}:${dayKey}`.
 */

import type { Task, TaskList } from "@/app/types";
import { getDeviceSync, type DeviceSyncEvent, type TaskListSync } from "@/app/lib/device-sync";
import {
  scheduleTaskNudge,
  cancelTaskNudge,
  scheduleTaskReminder,
  cancelTaskReminder,
} from "@/app/lib/reminder-scheduler";

// ── Storage Keys (gleiche Konstanten wie tasks.ts verwendet) ─────────────────

const TASKS_KEY = "aregoland_tasks";
const TASK_LISTS_KEY = "aregoland_task_lists";

function nowIso(): string { return new Date().toISOString(); }

/** Stempelt ein Objekt mit `updatedAt = jetzt`. */
export function stampUpdatedAt<T extends { updatedAt?: string }>(obj: T): T {
  return { ...obj, updatedAt: nowIso() };
}

/** Vergleicht zwei `updatedAt`-Werte. Fehlend → epoch (= verliert immer). */
function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function safeRead<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(key: string, list: unknown): void {
  localStorage.setItem(key, JSON.stringify(list));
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

// ── Broadcast-Helfer (Schreibseite) ──────────────────────────────────────────

function broadcast(event: DeviceSyncEvent): void {
  getDeviceSync().broadcast(event).catch(() => {});
}

export function broadcastTaskUpsert(task: Task, mode: 'add' | 'update' = 'update'): void {
  broadcast({
    type: mode === 'add' ? 'task_add' : 'task_update',
    task,
    ts: nowIso(),
  });
}

export function broadcastTaskRemove(taskId: string): void {
  broadcast({ type: 'task_remove', taskId, ts: nowIso() });
}

export function broadcastTaskListUpsert(list: TaskList | TaskListSync, mode: 'add' | 'update' = 'update'): void {
  const { items: _items, ...meta } = list as TaskList;
  broadcast({
    type: mode === 'add' ? 'task_list_add' : 'task_list_update',
    list: meta as TaskListSync,
    ts: nowIso(),
  });
}

export function broadcastTaskListRemove(listId: string): void {
  broadcast({ type: 'task_list_remove', listId, ts: nowIso() });
}

// ── Snapshot-Build (Antwort auf request_snapshot) ────────────────────────────

function buildSnapshot(): DeviceSyncEvent {
  return {
    type: 'tasks_snapshot',
    tasks: safeRead<Task>(TASKS_KEY),
    lists: safeRead<TaskListSync>(TASK_LISTS_KEY),
    ts: nowIso(),
  };
}

// ── Nudge-Reconciliation auf Empfänger-Seite ─────────────────────────────────

function reconcileNudge(task: Task) {
  // Snooze/Done sollen den Push abbestellen, offene Tasks bekommen einen frischen Plan.
  // scheduleTaskNudge ruft intern erst cancelTaskNudge — daher idempotent für Updates.
  if (task.status === 'open') {
    scheduleTaskNudge(task).catch(() => {});
  } else if (!task.recurrence) {
    cancelTaskNudge(task.id).catch(() => {});
  }

  // Echter Reminder (Sub c, 1108c): Reschedule für jeden Empfangs-Update,
  // sodass `reminder`/`recurrence`-Edits anderer Geräte hier korrekt feuern.
  // scheduleTaskReminder ruft intern erst cancelTaskReminder.
  scheduleTaskReminder(task).catch(() => {});
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ─────────

let tasksSyncWired = false;

export function initTasksSync(): void {
  if (tasksSyncWired) return;
  tasksSyncWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event) => {
    switch (event.type) {
      case 'task_add':
      case 'task_update': {
        if (internalSaveTask(event.task)) {
          reconcileNudge(event.task);
        }
        break;
      }
      case 'task_remove': {
        if (internalRemoveTask(event.taskId)) {
          cancelTaskNudge(event.taskId).catch(() => {});
          cancelTaskReminder(event.taskId).catch(() => {});
        }
        break;
      }
      case 'task_list_add':
      case 'task_list_update': {
        internalSaveTaskList(event.list);
        break;
      }
      case 'task_list_remove': {
        internalRemoveTaskList(event.listId);
        break;
      }

      case 'tasks_snapshot': {
        const tasksBefore = new Map(
          safeRead<Task>(TASKS_KEY).map((t) => [t.id, t.updatedAt] as const)
        );

        for (const t of event.tasks) internalSaveTask(t);
        for (const l of event.lists) internalSaveTaskList(l);

        // Nudges nur für tatsächlich neuere/neue Tasks reconcilen — verhindert
        // unnötige SW-Roundtrips beim Backfill nach Geräte-Re-Connect.
        for (const t of event.tasks) {
          if (ts(t.updatedAt) > ts(tasksBefore.get(t.id))) {
            reconcileNudge(t);
          }
        }
        break;
      }

      case 'request_snapshot': {
        sync.broadcast(buildSnapshot()).catch(() => {});
        break;
      }
    }
  });
}
