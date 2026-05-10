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
 * Roll-Over: Tasks ohne `dueDate` oder mit `dueDate <= today` und `status === open`
 * gelten heute als offen. Kein Datum wird mutiert — der Filter `getOpenTasksForToday()`
 * liefert die Tagesansicht ohne Schreibzugriff.
 *
 * Snooze: `snoozeTask(id, until)` setzt `status: snoozed` + `snoozedUntil`. Tasks
 * deren Snooze-Zeitpunkt verstrichen ist, werden in `getOpenTasksForToday()` wieder
 * als offen behandelt (lazy reactivation, keine Datenmutation).
 */

import type { Task, TaskList } from "@/app/types";

export const TASKS_KEY = "aregoland_tasks";
export const TASK_LISTS_KEY = "aregoland_task_lists";

/** Persistiert wird die TaskList ohne `items` — items sind beim Laden derived. */
type StoredTaskList = Omit<TaskList, "items">;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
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

// ── Tasks CRUD ──

export function loadTasks(): Task[] {
  try {
    const raw = localStorage.getItem(TASKS_KEY);
    const tasks: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(tasks) ? (tasks as Task[]) : [];
  } catch {
    return [];
  }
}

export function saveTasks(tasks: Task[]): void {
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  notifyTasksChanged();
}

export function addTask(
  input: Omit<Task, "id" | "createdAt" | "status"> & { status?: Task["status"] },
): Task {
  const task: Task = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: nowIso(),
    status: input.status ?? "open",
  };
  const all = loadTasks();
  all.push(task);
  saveTasks(all);
  return task;
}

export function updateTask(id: string, patch: Partial<Omit<Task, "id" | "createdAt">>): Task | undefined {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === id);
  if (idx < 0) return undefined;
  const next: Task = { ...all[idx], ...patch };
  all[idx] = next;
  saveTasks(all);
  return next;
}

export function removeTask(id: string): void {
  const all = loadTasks().filter((t) => t.id !== id);
  saveTasks(all);
}

// ── TaskLists CRUD ──

function loadStoredTaskLists(): StoredTaskList[] {
  try {
    const raw = localStorage.getItem(TASK_LISTS_KEY);
    const lists: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(lists) ? (lists as StoredTaskList[]) : [];
  } catch {
    return [];
  }
}

function saveStoredTaskLists(lists: StoredTaskList[]): void {
  localStorage.setItem(TASK_LISTS_KEY, JSON.stringify(lists));
  notifyTaskListsChanged();
}

/**
 * Liefert alle TaskLists mit zur Laufzeit aufgelösten `items` aus `aregoland_tasks`.
 * Reihenfolge der `items` folgt der Reihenfolge in der Tasks-Liste.
 */
export function loadTaskLists(): TaskList[] {
  const lists = loadStoredTaskLists();
  const tasks = loadTasks();
  return lists.map((meta) => ({
    ...meta,
    items: tasks.filter((t) => t.listId === meta.id),
  }));
}

/**
 * Persistiert die übergebenen Listen — `items` werden ignoriert (Wahrheit liegt
 * in `aregoland_tasks`). Listen-Konsistenz ist Aufrufer-Sache; um Tasks einer
 * Liste zuzuordnen, `addTask({ listId, ... })` oder `updateTask(id, { listId })`.
 */
export function saveTaskLists(lists: TaskList[]): void {
  const meta: StoredTaskList[] = lists.map(({ items: _items, ...rest }) => rest);
  saveStoredTaskLists(meta);
}

export function addTaskList(input: Omit<TaskList, "id" | "createdAt" | "items">): TaskList {
  const list: TaskList = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: nowIso(),
    items: [],
  };
  const stored = loadStoredTaskLists();
  stored.push({ id: list.id, title: list.title, createdAt: list.createdAt });
  saveStoredTaskLists(stored);
  return list;
}

export function updateTaskList(
  id: string,
  patch: Partial<Pick<TaskList, "title">>,
): TaskList | undefined {
  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === id);
  if (idx < 0) return undefined;
  stored[idx] = { ...stored[idx], ...patch };
  saveStoredTaskLists(stored);
  return { ...stored[idx], items: loadTasks().filter((t) => t.listId === id) };
}

/**
 * Entfernt die Liste. Tasks der Liste bleiben bestehen — ihre `listId` wird
 * gelöscht, sodass sie als freistehende Tasks weiterleben (kein Datenverlust).
 */
export function removeTaskList(id: string): void {
  const stored = loadStoredTaskLists().filter((l) => l.id !== id);
  saveStoredTaskLists(stored);
  const tasks = loadTasks();
  let mutated = false;
  for (const t of tasks) {
    if (t.listId === id) {
      delete t.listId;
      mutated = true;
    }
  }
  if (mutated) saveTasks(tasks);
}

// ── Tag-Filter & Status-Übergänge ──

/**
 * Liefert alle Tasks die heute als offen gelten:
 * - `status === 'open'` UND (`dueDate` fehlt ODER `dueDate <= today`)
 * - ODER: `status === 'snoozed'` und `snoozedUntil <= today` (Snooze abgelaufen → wieder offen)
 *
 * Keine Mutation der Daten — Roll-Over ergibt sich aus dem Filter.
 */
export function getOpenTasksForToday(): Task[] {
  const today = todayIso();
  return loadTasks().filter((t) => {
    if (t.status === "open") {
      return !t.dueDate || t.dueDate <= today;
    }
    if (t.status === "snoozed") {
      return !!t.snoozedUntil && t.snoozedUntil.slice(0, 10) <= today;
    }
    return false;
  });
}

export function markTaskDone(id: string): Task | undefined {
  return updateTask(id, { status: "done", snoozedUntil: undefined });
}

/**
 * Verschiebt einen Task in den Snooze-Zustand. `until` als ISO-Datetime oder
 * ISO-Date (YYYY-MM-DD) — kürzere Form wird als Beginn des Tages interpretiert.
 */
export function snoozeTask(id: string, until: string): Task | undefined {
  return updateTask(id, { status: "snoozed", snoozedUntil: until });
}
