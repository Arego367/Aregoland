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
import { logDiag } from "@/app/lib/diagnostics";
import {
  scheduleTaskNudge,
  cancelTaskNudge,
  scheduleTaskReminder,
  cancelTaskReminder,
} from "@/app/lib/reminder-scheduler";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
  exportTombstones,
  mergeTombstones,
} from "@/app/lib/device-sync-tombstones";

// Lösch-Notiz-Töpfe (Aufgabe 370). Exportiert, weil auch der Invite-Empfangspfad
// in `tasks.ts` gegen dieselben Notizen prüft (Wiederbelebungs-Schutz).
export const POT_TASK = "task";
export const POT_TASK_LIST = "task_list";

// ── Storage Keys (gleiche Konstanten wie tasks.ts verwendet) ─────────────────

const TASKS_KEY = "aregoland_tasks";
const TASK_LISTS_KEY = "aregoland_task_lists";

function nowIso(): string { return new Date().toISOString(); }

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
  if (isResurrection(POT_TASK, task.id, ts(task.updatedAt))) return false;
  const all = safeRead<Task>(TASKS_KEY);
  const idx = all.findIndex((t) => t.id === task.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(task.updatedAt)) return false;
    all[idx] = task;
  } else {
    all.push(task);
  }
  clearTombstone(POT_TASK, task.id);
  safeWrite(TASKS_KEY, all);
  notifyTasks();
  return true;
}

export function internalRemoveTask(taskId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_TASK, taskId, deletedAtMs);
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
  clearTombstone(POT_TASK_LIST, list.id);
  safeWrite(TASK_LISTS_KEY, all);
  notifyTaskLists();
  return true;
}

export function internalRemoveTaskList(listId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_TASK_LIST, listId, deletedAtMs);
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
  logDiag("day", "task → devices", `mode=${mode}`);
}

export function broadcastTaskRemove(taskId: string): void {
  // 370: lokale Löschung muss AUCH auf dem auslösenden Gerät eine Lösch-Notiz
  // hinterlassen — sonst belebt ein späterer Schnappschuss eines Dritt-Geräts den
  // Eintrag hier wieder. `markTombstone` hebt nur an, also doppelt-sicher idempotent.
  markTombstone(POT_TASK, taskId);
  broadcast({ type: 'task_remove', taskId, ts: nowIso() });
  logDiag("day", "task → devices", "mode=remove");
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
  markTombstone(POT_TASK_LIST, listId);
  broadcast({ type: 'task_list_remove', listId, ts: nowIso() });
}

// ── Snapshot-Build (Antwort auf request_snapshot) ────────────────────────────

function buildSnapshot(): DeviceSyncEvent {
  const tasks = safeRead<Task>(TASKS_KEY);
  const lists = safeRead<TaskListSync>(TASK_LISTS_KEY);
  logDiag("day", "task snapshot → new device", `tasks=${tasks.length} lists=${lists.length}`);
  return {
    type: 'tasks_snapshot',
    tasks,
    lists,
    tombstones: exportTombstones([POT_TASK, POT_TASK_LIST]),
    ts: nowIso(),
  };
}

/** 370: lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (kein Re-Broadcast). */
function pruneTombstonedTasks(): void {
  const tasks = safeRead<Task>(TASKS_KEY);
  const keepTasks = tasks.filter((t) => !isResurrection(POT_TASK, t.id, ts(t.updatedAt)));
  if (keepTasks.length !== tasks.length) {
    safeWrite(TASKS_KEY, keepTasks);
    notifyTasks();
  }
  const lists = safeRead<TaskListSync>(TASK_LISTS_KEY);
  const keepLists = lists.filter((l) => !isResurrection(POT_TASK_LIST, l.id, ts(l.updatedAt)));
  if (keepLists.length !== lists.length) {
    safeWrite(TASK_LISTS_KEY, keepLists);
    notifyTaskLists();
  }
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
          logDiag("day", "task ← device", `mode=${event.type === 'task_add' ? 'add' : 'update'}`);
          reconcileNudge(event.task);
        }
        break;
      }
      case 'task_remove': {
        if (internalRemoveTask(event.taskId, Date.parse(event.ts) || Date.now())) {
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
        internalRemoveTaskList(event.listId, Date.parse(event.ts) || Date.now());
        break;
      }

      case 'tasks_snapshot': {
        mergeTombstones(event.tombstones);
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
        // Lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (257b).
        pruneTombstonedTasks();
        break;
      }

      case 'request_snapshot': {
        sync.broadcast(buildSnapshot()).catch(() => {});
        break;
      }
    }
  });
}
