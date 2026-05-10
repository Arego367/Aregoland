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
 *
 * Recurrence (Tag-Modul Sub c, 1108c): Tasks mit `recurrence` (RRULE) werden pro
 * Vorkommen expandiert (`expandTaskOccurrences()`). Der Done-/Snooze-State pro
 * Vorkommen lebt im Master via `completedDates` und `snoozedDates`. Mutationen mit
 * einer Vorkommen-ID (`masterId@YYYY-MM-DD`) werden in diese Maps übersetzt — der
 * UI-Layer arbeitet weiter mit „flachen" Task-IDs.
 *
 * Multi-Device-Sync (Tag-Modul Sub d, 1086d): Jede Mutation stempelt `updatedAt`
 * und broadcastet via `tasks-sync.ts` an verknüpfte Geräte. Last-Write-Wins beim
 * Empfänger.
 */

import type {
  Task,
  TaskList,
  TaskInvitedMember,
  TaskListInvitedMember,
  TaskStatus,
} from "@/app/types";
import { expandRecurrence } from "@/app/lib/rrule";
import {
  broadcastTaskUpsert,
  broadcastTaskRemove,
  broadcastTaskListUpsert,
  broadcastTaskListRemove,
} from "@/app/lib/tasks-sync";
import {
  scheduleTaskNudge,
  cancelTaskNudge,
  scheduleTaskReminder,
  cancelTaskReminder,
} from "@/app/lib/reminder-scheduler";

export const TASKS_KEY = "aregoland_tasks";
export const TASK_LISTS_KEY = "aregoland_task_lists";

/** Trennzeichen zwischen Master-ID und Vorkommen-Datum in virtuellen IDs. */
export const TASK_OCCURRENCE_SEP = "@";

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
  input: Omit<Task, "id" | "createdAt" | "status" | "updatedAt"> & { status?: Task["status"] },
): Task {
  const task: Task = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: nowIso(),
    status: input.status ?? "open",
    updatedAt: nowIso(),
  };
  const all = loadTasks();
  all.push(task);
  saveTasks(all);
  broadcastTaskUpsert(task, 'add');
  reconcileTaskScheduling(task, task.id);
  return task;
}

export function updateTask(id: string, patch: Partial<Omit<Task, "id" | "createdAt">>): Task | undefined {
  // Vorkommen-IDs (master@date) gehören in das per-Vorkommen-State des Masters.
  const occ = parseTaskOccurrenceId(id);
  if (occ) {
    if (patch.status === 'done') return markTaskOccurrenceDone(occ.masterId, occ.date);
    if (patch.status === 'open') return unmarkTaskOccurrence(occ.masterId, occ.date);
    if (patch.status === 'snoozed' && patch.snoozedUntil) {
      return snoozeTaskOccurrence(occ.masterId, occ.date, patch.snoozedUntil);
    }
    // Andere Patches (z.B. Titel-Edit) wirken immer auf den Master.
    return updateTask(occ.masterId, patch);
  }

  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === id);
  if (idx < 0) return undefined;
  const next: Task = { ...all[idx], ...patch, updatedAt: nowIso() };
  all[idx] = next;
  saveTasks(all);
  broadcastTaskUpsert(next, 'update');
  reconcileTaskScheduling(next, next.id);
  return next;
}

export function removeTask(id: string): void {
  // Vorkommen-IDs „löschen" = das einzelne Vorkommen abhaken (markiere als done),
  // damit die Recurrence-Serie als Ganzes erhalten bleibt. Wer die Serie ganz
  // löschen will, ruft removeTask mit der Master-ID.
  const occ = parseTaskOccurrenceId(id);
  if (occ) {
    markTaskOccurrenceDone(occ.masterId, occ.date);
    return;
  }
  const before = loadTasks();
  const all = before.filter((t) => t.id !== id);
  if (all.length === before.length) return;
  saveTasks(all);
  broadcastTaskRemove(id);
  reconcileTaskScheduling(null, id);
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

export function addTaskList(input: Omit<TaskList, "id" | "createdAt" | "items" | "updatedAt">): TaskList {
  const list: TaskList = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: nowIso(),
    items: [],
    updatedAt: nowIso(),
  };
  const stored = loadStoredTaskLists();
  const meta: StoredTaskList = {
    id: list.id,
    title: list.title,
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
  };
  stored.push(meta);
  saveStoredTaskLists(stored);
  broadcastTaskListUpsert(meta, 'add');
  return list;
}

export function updateTaskList(
  id: string,
  patch: Partial<Pick<TaskList, "title">>,
): TaskList | undefined {
  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === id);
  if (idx < 0) return undefined;
  const nextMeta: StoredTaskList = { ...stored[idx], ...patch, updatedAt: nowIso() };
  stored[idx] = nextMeta;
  saveStoredTaskLists(stored);
  broadcastTaskListUpsert(nextMeta, 'update');
  return { ...nextMeta, items: loadTasks().filter((t) => t.listId === id) };
}

/**
 * Entfernt die Liste. Tasks der Liste bleiben bestehen — ihre `listId` wird
 * gelöscht, sodass sie als freistehende Tasks weiterleben (kein Datenverlust).
 * Jede `listId`-Mutation broadcastet einzeln als `task_update`, damit andere
 * Geräte ihren Stand konsistent nachziehen.
 */
export function removeTaskList(id: string): void {
  const before = loadStoredTaskLists();
  const stored = before.filter((l) => l.id !== id);
  const listExisted = stored.length !== before.length;
  if (listExisted) saveStoredTaskLists(stored);
  const tasks = loadTasks();
  const updatedTasks: Task[] = [];
  let mutated = false;
  for (const t of tasks) {
    if (t.listId === id) {
      delete t.listId;
      t.updatedAt = nowIso();
      updatedTasks.push(t);
      mutated = true;
    }
  }
  if (mutated) saveTasks(tasks);
  if (listExisted) broadcastTaskListRemove(id);
  for (const t of updatedTasks) broadcastTaskUpsert(t, 'update');
}

// ── Recurrence-Vorkommen (Sub c, 1108c) ──

/**
 * Erkennt eine Vorkommen-ID der Form `masterId@YYYY-MM-DD`. Liefert `null`,
 * wenn `id` keine Vorkommen-ID ist (z.B. einfache UUID).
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

/** Status eines einzelnen Vorkommens auf Basis der Master-Maps berechnen. */
function occurrenceStatus(master: Task, date: string): { status: Task['status']; snoozedUntil?: string } {
  if (master.completedDates?.includes(date)) return { status: 'done' };
  const snoozedUntil = master.snoozedDates?.[date];
  if (snoozedUntil) return { status: 'snoozed', snoozedUntil };
  return { status: 'open' };
}

/** Baut den virtuellen Task für ein Vorkommen — eigene ID + dueDate + Status. */
function buildOccurrence(master: Task, date: string): Task {
  const { status, snoozedUntil } = occurrenceStatus(master, date);
  return {
    ...master,
    id: buildTaskOccurrenceId(master.id, date),
    dueDate: date,
    status,
    snoozedUntil,
    // recurrence/completedDates/snoozedDates sind Master-Belang — beim Vorkommen
    // weglassen, damit Down-Stream-Code (z.B. Editor-Picker) den Master nicht
    // versehentlich überschreibt.
    recurrence: undefined,
    completedDates: undefined,
    snoozedDates: undefined,
  };
}

/**
 * Expandiert alle wiederkehrenden Tasks im Bestand auf ihre Vorkommen im
 * Bereich `[rangeStart, rangeEnd]` (jeweils YYYY-MM-DD inklusiv). Liefert
 * eine flache Liste virtueller Tasks (ID `master@date`, eigener Status). Für
 * nicht-wiederkehrende Tasks NICHT verwenden — siehe `getOpenTasksForToday`.
 */
export function expandTaskOccurrences(
  tasks: Task[],
  rangeStart: string,
  rangeEnd: string,
): Task[] {
  const out: Task[] = [];
  for (const t of tasks) {
    if (!t.recurrence || !t.dueDate) continue;
    const dates = expandRecurrence(t.dueDate, t.recurrence, rangeStart, rangeEnd);
    for (const d of dates) out.push(buildOccurrence(t, d));
  }
  return out;
}

/** Markiert ein einzelnes Vorkommen einer Recurrence als erledigt. */
export function markTaskOccurrenceDone(masterId: string, date: string): Task | undefined {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === masterId);
  if (idx < 0) return undefined;
  const master = all[idx];
  const completed = new Set(master.completedDates ?? []);
  completed.add(date);
  const snoozed = { ...(master.snoozedDates ?? {}) };
  delete snoozed[date];
  const next: Task = {
    ...master,
    completedDates: Array.from(completed),
    snoozedDates: Object.keys(snoozed).length > 0 ? snoozed : undefined,
    updatedAt: nowIso(),
  };
  all[idx] = next;
  saveTasks(all);
  broadcastTaskUpsert(next, 'update');
  reconcileTaskScheduling(next, next.id);
  return buildOccurrence(next, date);
}

/** Setzt ein einzelnes Vorkommen wieder auf offen (entfernt aus done + snoozed). */
export function unmarkTaskOccurrence(masterId: string, date: string): Task | undefined {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === masterId);
  if (idx < 0) return undefined;
  const master = all[idx];
  const completed = (master.completedDates ?? []).filter((d) => d !== date);
  const snoozed = { ...(master.snoozedDates ?? {}) };
  delete snoozed[date];
  const next: Task = {
    ...master,
    completedDates: completed.length > 0 ? completed : undefined,
    snoozedDates: Object.keys(snoozed).length > 0 ? snoozed : undefined,
    updatedAt: nowIso(),
  };
  all[idx] = next;
  saveTasks(all);
  broadcastTaskUpsert(next, 'update');
  reconcileTaskScheduling(next, next.id);
  return buildOccurrence(next, date);
}

/** Verschiebt ein einzelnes Vorkommen in den Snooze-Zustand. */
export function snoozeTaskOccurrence(masterId: string, date: string, until: string): Task | undefined {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === masterId);
  if (idx < 0) return undefined;
  const master = all[idx];
  const completed = (master.completedDates ?? []).filter((d) => d !== date);
  const snoozed = { ...(master.snoozedDates ?? {}), [date]: until };
  const next: Task = {
    ...master,
    completedDates: completed.length > 0 ? completed : undefined,
    snoozedDates: snoozed,
    updatedAt: nowIso(),
  };
  all[idx] = next;
  saveTasks(all);
  broadcastTaskUpsert(next, 'update');
  reconcileTaskScheduling(next, next.id);
  return buildOccurrence(next, date);
}

// ── Tag-Filter & Status-Übergänge ──

/**
 * Liefert alle Tasks die heute als offen gelten:
 * - Nicht-wiederkehrend: `status === 'open'` UND (`dueDate` fehlt ODER `dueDate <= today`)
 *   ODER: `status === 'snoozed'` und `snoozedUntil <= today` (Snooze abgelaufen → wieder offen)
 * - Wiederkehrend: für jedes Vorkommen mit Datum ≤ today wird der per-Vorkommen-Status
 *   geprüft (open / snoozed-expired). Ergebnis sind virtuelle Tasks mit ID
 *   `master@YYYY-MM-DD` und passendem `dueDate`.
 *
 * Keine Mutation der Daten — Roll-Over ergibt sich aus dem Filter.
 */
export function getOpenTasksForToday(): Task[] {
  const today = todayIso();
  const all = loadTasks();
  const out: Task[] = [];
  for (const t of all) {
    if (t.recurrence && t.dueDate) {
      // Recurrence: alle Vorkommen ab Serienstart bis heute durchgehen — auch
      // ältere offene/snooze-abgelaufene Vorkommen rollen mit.
      const occurrences = expandRecurrence(t.dueDate, t.recurrence, t.dueDate, today);
      for (const date of occurrences) {
        const occ = buildOccurrence(t, date);
        if (occ.status === 'open') {
          out.push(occ);
        } else if (occ.status === 'snoozed') {
          if (occ.snoozedUntil && occ.snoozedUntil.slice(0, 10) <= today) out.push(occ);
        }
      }
      continue;
    }
    if (t.status === "open") {
      if (!t.dueDate || t.dueDate <= today) out.push(t);
    } else if (t.status === "snoozed") {
      if (t.snoozedUntil && t.snoozedUntil.slice(0, 10) <= today) out.push(t);
    }
  }
  return out;
}

export function markTaskDone(id: string): Task | undefined {
  const occ = parseTaskOccurrenceId(id);
  if (occ) return markTaskOccurrenceDone(occ.masterId, occ.date);
  return updateTask(id, { status: "done", snoozedUntil: undefined });
}

/**
 * Verschiebt einen Task in den Snooze-Zustand. `until` als ISO-Datetime oder
 * ISO-Date (YYYY-MM-DD) — kürzere Form wird als Beginn des Tages interpretiert.
 */
export function snoozeTask(id: string, until: string): Task | undefined {
  const occ = parseTaskOccurrenceId(id);
  if (occ) return snoozeTaskOccurrence(occ.masterId, occ.date, until);
  return updateTask(id, { status: "snoozed", snoozedUntil: until });
}

// ── Eingeladene Mitglieder (Sub d, 1108d) ────────────────────────────────────

/**
 * True, wenn die Aufgabe ein kollaboratives Objekt mit Mitgliedern ist —
 * unabhängig davon, ob ich Sender oder Empfänger bin.
 */
export function isInvitedTask(task: Task): boolean {
  return Array.isArray(task.invitedMembers) && task.invitedMembers.length > 0;
}

/** Findet den eigenen Mitglieder-Eintrag (oder undefined). */
export function getOwnInvitedMember(
  task: Task,
  aregolandId: string,
): TaskInvitedMember | undefined {
  return task.invitedMembers?.find((m) => m.aregolandId === aregolandId);
}

/**
 * Spiegelt den eigenen Status in `invitedMembers` und in `task.status`. Wird
 * lokal aufgerufen, wenn der Nutzer eine eingeladene Aufgabe abhakt / snoozt.
 *
 * Liefert den aktualisierten Master-Task. Nicht über `updateTask` — wir
 * brauchen Kontrolle über den `updatedAt`-Stempel im Mitglieder-Eintrag.
 */
export function setLocalMemberStatus(
  taskId: string,
  aregolandId: string,
  name: string,
  status: TaskStatus,
  snoozedUntil?: string,
): Task | undefined {
  const occ = parseTaskOccurrenceId(taskId);
  const masterId = occ ? occ.masterId : taskId;
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === masterId);
  if (idx < 0) return undefined;
  const master = all[idx];
  const stamp = nowIso();
  const members = (master.invitedMembers ?? []).slice();
  const memberIdx = members.findIndex((m) => m.aregolandId === aregolandId);
  const memberEntry: TaskInvitedMember = {
    aregolandId,
    name,
    status,
    updatedAt: stamp,
  };
  if (memberIdx >= 0) members[memberIdx] = memberEntry;
  else members.push(memberEntry);

  // Bei nicht-recurrenten Aufgaben den Master-Status spiegeln (für Tag-Filter,
  // Roll-Over und Editor-Vorbelegung). Recurrente Aufgaben pflegen den Status
  // pro Vorkommen über completedDates / snoozedDates — der Master-Status
  // bleibt dort `open`.
  let nextMaster: Task = { ...master, invitedMembers: members, updatedAt: stamp };
  if (!master.recurrence) {
    nextMaster.status = status;
    nextMaster.snoozedUntil = status === 'snoozed' ? snoozedUntil : undefined;
  }
  if (occ && master.recurrence) {
    // Vorkommen-State weiter über die bestehenden Maps führen — die Member-
    // Synchronisation dort ist eine künftige Erweiterung, hier Best-Effort.
    if (status === 'done') {
      const completed = new Set(master.completedDates ?? []);
      completed.add(occ.date);
      nextMaster = {
        ...nextMaster,
        completedDates: Array.from(completed),
      };
    }
  }
  all[idx] = nextMaster;
  saveTasks(all);
  broadcastTaskUpsert(nextMaster, 'update');
  reconcileTaskScheduling(nextMaster, nextMaster.id);
  return nextMaster;
}

/**
 * Merged einen via P2P empfangenen Status-Update eines Mitglieds in den lokalen
 * Task. LWW gegen den bestehenden `updatedAt`-Stempel im Mitglieder-Eintrag.
 *
 * Liefert true, wenn ein Update angewendet wurde.
 */
export function applyRemoteMemberStatus(
  taskId: string,
  member: TaskInvitedMember,
): boolean {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === taskId);
  if (idx < 0) return false;
  const master = all[idx];
  const members = (master.invitedMembers ?? []).slice();
  const memberIdx = members.findIndex((m) => m.aregolandId === member.aregolandId);
  if (memberIdx >= 0) {
    const existing = members[memberIdx];
    if (Date.parse(existing.updatedAt) >= Date.parse(member.updatedAt)) return false;
    members[memberIdx] = member;
  } else {
    members.push(member);
  }
  const next: Task = { ...master, invitedMembers: members };
  // Bei eingehenden Updates den eigenen Master-Stempel NICHT verändern —
  // Multi-Device-Sync würde sonst die fremden Stati als Master-Edit propagieren.
  all[idx] = next;
  saveTasks(all);
  return true;
}

/**
 * Speichert eine empfangene eingeladene Aufgabe lokal. Wenn die Aufgabe noch
 * nicht im Topf liegt, wird sie hinzugefügt. Sonst wird sie via LWW gemerged
 * (gleiche Logik wie Multi-Device-Sync).
 *
 * Der Empfänger bekommt einen eigenen Mitglieder-Eintrag mit `status: 'open'`,
 * falls noch nicht vorhanden.
 */
export function applyReceivedInvite(
  incoming: Task,
  myAregolandId: string,
  myName: string,
  invitedBy: string,
): Task {
  const all = loadTasks();
  const idx = all.findIndex((t) => t.id === incoming.id);
  const stamp = nowIso();
  const members = (incoming.invitedMembers ?? []).slice();
  if (!members.find((m) => m.aregolandId === myAregolandId)) {
    members.push({
      aregolandId: myAregolandId,
      name: myName,
      status: 'open',
      updatedAt: stamp,
    });
  }
  const merged: Task = {
    ...incoming,
    status: incoming.status === 'done' ? 'open' : incoming.status,
    invitedMembers: members,
    invitedBy,
    updatedAt: incoming.updatedAt ?? stamp,
  };
  if (idx < 0) {
    all.push(merged);
  } else {
    const existing = all[idx];
    const existingTs = existing.updatedAt ? Date.parse(existing.updatedAt) : 0;
    const incomingTs = merged.updatedAt ? Date.parse(merged.updatedAt) : 0;
    if (existingTs >= incomingTs) return existing;
    all[idx] = merged;
  }
  saveTasks(all);
  reconcileTaskScheduling(merged, merged.id);
  return merged;
}

/**
 * Setzt die Mitglieder einer Liste lokal und propagiert sie auf alle Items
 * der Liste. Bestehende Mitglieder-Stati an den Items bleiben erhalten —
 * neue Mitglieder werden mit `status: 'open'` hinzugefügt. Liefert die
 * aktualisierte Liste.
 */
export function setListMembers(
  listId: string,
  members: TaskListInvitedMember[],
): TaskList | undefined {
  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === listId);
  if (idx < 0) return undefined;
  const stamp = nowIso();
  const nextMeta: StoredTaskList = {
    ...stored[idx],
    invitedMembers: members.length > 0 ? members : undefined,
    updatedAt: stamp,
  };
  stored[idx] = nextMeta;
  saveStoredTaskLists(stored);
  broadcastTaskListUpsert(nextMeta, 'update');

  const tasks = loadTasks();
  let mutated = false;
  for (const t of tasks) {
    if (t.listId !== listId) continue;
    const memberMap = new Map<string, TaskInvitedMember>();
    for (const m of t.invitedMembers ?? []) memberMap.set(m.aregolandId, m);
    for (const lm of members) {
      if (!memberMap.has(lm.aregolandId)) {
        memberMap.set(lm.aregolandId, {
          aregolandId: lm.aregolandId,
          name: lm.name,
          status: 'open',
          updatedAt: stamp,
        });
      }
    }
    const nextMembers = Array.from(memberMap.values());
    const had = (t.invitedMembers ?? []).length;
    if (nextMembers.length !== had) {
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
 * Speichert eine empfangene eingeladene Liste lokal. Tasks in der Liste werden
 * separat als Aufgaben-Invites verteilt — diese Funktion legt nur die
 * Listen-Metadaten an.
 */
export function applyReceivedListInvite(
  incoming: TaskList,
  myAregolandId: string,
  invitedBy: string,
): TaskList {
  const stored = loadStoredTaskLists();
  const idx = stored.findIndex((l) => l.id === incoming.id);
  const members = (incoming.invitedMembers ?? []).slice();
  if (!members.find((m) => m.aregolandId === myAregolandId)) {
    members.push({ aregolandId: myAregolandId, name: '', role: 'editor' });
  }
  const meta: StoredTaskList = {
    id: incoming.id,
    title: incoming.title,
    createdAt: incoming.createdAt,
    updatedAt: incoming.updatedAt ?? nowIso(),
    invitedMembers: members,
    invitedBy,
  };
  if (idx < 0) {
    stored.push(meta);
  } else {
    const existingTs = stored[idx].updatedAt ? Date.parse(stored[idx].updatedAt!) : 0;
    const incomingTs = meta.updatedAt ? Date.parse(meta.updatedAt) : 0;
    if (existingTs >= incomingTs) return { ...stored[idx], items: loadTasks().filter((t) => t.listId === meta.id) };
    stored[idx] = meta;
  }
  saveStoredTaskLists(stored);
  return { ...meta, items: loadTasks().filter((t) => t.listId === meta.id) };
}
