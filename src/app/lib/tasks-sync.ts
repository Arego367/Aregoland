/**
 * Tasks-Sync — Registrierung der Töpfe `task` und `task_list` am gemeinsamen
 * Daten-Verteiler (sync-engine.ts).
 *
 * Töpfe (beide in localStorage, gleicher Browser-Origin):
 *  - `aregoland_tasks`       — Task[]  (flach, mit optionalem `listId`-Verweis)
 *  - `aregoland_task_lists`  — TaskListSync[]  (Metadaten ohne items)
 *
 * Lösch-Notizen, Voll-/Delta-Abgleich: zentral in der Engine. Aufgaben mergen
 * seit 2944 nach Teilen statt als Ganzes (`mergeTaskReplicas`), Listen per LWW.
 * Hiesiger Sonderfall (Nach-Abgleich-Haken): die SW-Task-Nudges/-Reminder
 * werden nach jeder übernommenen Fern-Änderung lokal nachgezogen, damit
 * Push-Erinnerungen auf jedem Gerät korrekt feuern. Der Service Worker
 * dedupliziert über `tag: reminder-task:${taskId}:${dayKey}`.
 */

import type {
  Task,
  TaskList,
  TaskApprovalReport,
  TaskInvitedMember,
  TaskOccurrenceMark,
  TaskCancelMark,
} from "@/app/types";
import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { logDiag } from "@/app/lib/diagnostics";
import { withCancelMarkApplied } from "@/app/lib/task-cancel";
import {
  scheduleTaskNudge,
  cancelTaskNudge,
  scheduleTaskReminder,
  cancelTaskReminder,
} from "@/app/lib/reminder-scheduler";
import { isResurrection } from "@/app/lib/device-sync-tombstones";
import { deleteAttachmentsForGroup } from "@/app/lib/group-attachments";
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

const CORRUPT_KEY_OF: Record<string, LocalKey> = {
  aregoland_tasks: TASKS_CORRUPT_KEY,
  aregoland_task_lists: TASK_LISTS_CORRUPT_KEY,
};

/** Puts the unreadable raw text of a task store aside (see above). */
export function keepCorruptTaskStore(key: string, raw: string): void {
  const aside = CORRUPT_KEY_OF[key];
  if (!aside) return;
  if (readLocal(aside) === raw) return;
  writeLocal(aside, raw);
  logDiag("day", "task store unreadable", `key=${key} chars=${raw.length}`);
}

/**
 * Reads one of the two task stores as an array. Unreadable (bad JSON, not an
 * array) → the raw text is kept aside first ({@link keepCorruptTaskStore}),
 * then `[]`. `tasks.ts` reads through here too, so both doors behave alike.
 */
export function readTaskStore<T>(key: string): T[] {
  const raw = readLocal(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed as T[];
  } catch {
    // fall through
  }
  keepCorruptTaskStore(key, raw);
  return [];
}

function safeRead<T>(key: string): T[] {
  return readTaskStore<T>(key);
}

// ── Replica merge (2944 e9) ──────────────────────────────────────────────────
//
// Until 2944 the device sync let the whole task win on `updatedAt`. Two of my
// devices ticking different days of one series, a snooze on one and a tick on
// the other, a member's status only one device received — the older snapshot
// lost all of it, or overwrote it. The task is now merged by its parts:
//  • scalars (title, date, recurrence, …) — the newer task wins, as before;
//  • `completedDates` / `snoozedDates` — per DATE, the newer `occStamps[date]`
//    wins (one date's tick and snooze are one value: ticking clears a snooze);
//  • `invitedMembers` — per ENTRY over the entry's own `updatedAt`, with the
//    per-occurrence maps of an entry merged per key.
// Concurrent multi-tap on the SAME date of two devices stays last-write-wins on
// that date (a counter per device would be a new data shape).

function normCompleted(cd: unknown): Record<string, number> {
  if (Array.isArray(cd)) {
    const map: Record<string, number> = {};
    for (const d of cd) if (typeof d === "string") map[d] = (map[d] ?? 0) + 1;
    return map;
  }
  return cd && typeof cd === "object" ? (cd as Record<string, number>) : {};
}

/** When did this replica last change the state of `date`? */
function occTime(t: Task, date: string): number {
  // Written without per-date stamps (an older version, or a copy that never
  // ticked a date): a state it CARRIES for the date counts with the task's own
  // stamp, the latest moment it can have changed. A date it carries nothing
  // for was never touched there — the task's stamp would let any later edit
  // (a title) erase another device's tick on that date.
  if (!t.occStamps) {
    const carries = (normCompleted(t.completedDates)[date] ?? 0) > 0 || !!t.snoozedDates?.[date];
    return carries ? ts(t.updatedAt) : 0;
  }
  return ts(t.occStamps[date]);
}

function keysOf(...maps: Array<Record<string, unknown> | undefined>): Set<string> {
  const out = new Set<string>();
  for (const m of maps) if (m) for (const k of Object.keys(m)) out.add(k);
  return out;
}

function mergeOccurrenceState(newer: Task, older: Task): Pick<Task, "completedDates" | "snoozedDates" | "cancelledDates" | "occStamps"> {
  const nc = normCompleted(newer.completedDates);
  const oc = normCompleted(older.completedDates);
  const ns = newer.snoozedDates ?? {};
  const os = older.snoozedDates ?? {};
  // 3300c: „abgesagt" is a third per-date state, merged by the same stamp.
  const nx = newer.cancelledDates ?? {};
  const ox = older.cancelledDates ?? {};
  const completed: Record<string, number> = {};
  const snoozed: Record<string, string> = {};
  const cancelled: Record<string, string> = {};
  const stamps: Record<string, string> = {};
  for (const date of keysOf(nc, oc, ns, os, nx, ox, newer.occStamps, older.occStamps)) {
    const fromOlder = occTime(older, date) > occTime(newer, date);
    const c = fromOlder ? oc[date] : nc[date];
    const s = fromOlder ? os[date] : ns[date];
    const x = fromOlder ? ox[date] : nx[date];
    if (c && c > 0) completed[date] = c;
    if (s) snoozed[date] = s;
    if (x && typeof x === "string") cancelled[date] = x;
    const a = newer.occStamps?.[date];
    const b = older.occStamps?.[date];
    const stamp = a && b ? (ts(a) >= ts(b) ? a : b) : (a ?? b);
    if (stamp) stamps[date] = stamp;
  }
  const hasStamps = !!newer.occStamps || !!older.occStamps;
  return {
    completedDates: Object.keys(completed).length ? completed : undefined,
    snoozedDates: Object.keys(snoozed).length ? snoozed : undefined,
    cancelledDates: Object.keys(cancelled).length ? cancelled : undefined,
    occStamps: hasStamps && Object.keys(stamps).length ? stamps : undefined,
  };
}

/** Per-key LWW of two per-occurrence mark maps (2944 e6). */
export function mergeOccurrenceMarks(
  a?: Record<string, TaskOccurrenceMark>,
  b?: Record<string, TaskOccurrenceMark>,
): Record<string, TaskOccurrenceMark> | undefined {
  if (!a && !b) return undefined;
  const out: Record<string, TaskOccurrenceMark> = { ...(a ?? {}) };
  for (const [k, v] of Object.entries(b ?? {})) {
    // 3005: eine kaputte Marke (`null`, von vor der Eingangs-Prüfung in
    // `applyReceivedInvite`) bricht den Abgleich nicht mehr ab und verdrängt
    // keine heile.
    if (!v || typeof v !== "object") continue;
    const prev = out[k];
    if (!prev || typeof prev !== "object" || ts(v.updatedAt) > ts(prev.updatedAt)) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Two replicas of ONE member entry (same device id): the entry with the newer
 * `updatedAt` carries the wholesale part (status, name, single-slot report);
 * the per-occurrence maps merge per key. A pending report the newer entry does
 * not carry only survives when it was made AFTER that entry was written — a
 * report the newer side already decided on (and so removed) stays removed.
 */
export function mergeMemberReplicas(x: TaskInvitedMember, y: TaskInvitedMember): TaskInvitedMember {
  const yNewer = ts(y.updatedAt) > ts(x.updatedAt);
  const base = yNewer ? y : x;
  const other = yNewer ? x : y;
  const approved: Record<string, string> = { ...(base.approvedDates ?? {}) };
  for (const [k, v] of Object.entries(other.approvedDates ?? {})) {
    if (!approved[k] || ts(v) > ts(approved[k])) approved[k] = v;
  }
  const pending: Record<string, TaskApprovalReport> = { ...(base.pendingApprovals ?? {}) };
  for (const [k, v] of Object.entries(other.pendingApprovals ?? {})) {
    const cur = pending[k];
    if (cur) {
      if (ts(v.reportedAt) > ts(cur.reportedAt)) pending[k] = v;
    } else if (ts(v.reportedAt) > ts(base.updatedAt)) {
      pending[k] = v;
    }
  }
  for (const k of Object.keys(pending)) {
    if (approved[k] && ts(approved[k]) >= ts(pending[k].reportedAt)) delete pending[k];
  }
  const occurrences = mergeOccurrenceMarks(base.occurrences, other.occurrences);
  const out: TaskInvitedMember = { ...base };
  if (Object.keys(pending).length) out.pendingApprovals = pending; else delete out.pendingApprovals;
  if (Object.keys(approved).length) out.approvedDates = approved; else delete out.approvedDates;
  if (occurrences) out.occurrences = occurrences; else delete out.occurrences;
  return out;
}

/**
 * Merges the member lists of two replicas. Entries of the newer replica stay;
 * an entry only the OLDER replica has stays only when it changed after the
 * newer replica was written (the newer one cannot have removed what it never
 * saw) — otherwise the newer replica removed it (leave, un-invite). A newer
 * replica that is not shared any more stays unshared.
 */
function mergeMemberLists(
  newer: TaskInvitedMember[] | undefined,
  older: TaskInvitedMember[] | undefined,
  newerTaskTs: number,
): TaskInvitedMember[] | undefined {
  if (!newer || newer.length === 0) return newer;
  const olderById = new Map((older ?? []).map((m) => [m.deviceId, m] as const));
  const out: TaskInvitedMember[] = newer.map((m) => {
    const o = olderById.get(m.deviceId);
    return o ? mergeMemberReplicas(m, o) : m;
  });
  const have = new Set(newer.map((m) => m.deviceId));
  for (const o of older ?? []) {
    if (have.has(o.deviceId)) continue;
    if (ts(o.updatedAt) > newerTaskTs) out.push(o);
  }
  return out;
}

/** The merge of two replicas of one task (see the block comment above). */
export function mergeTaskReplicas(local: Task, incoming: Task): Task {
  const incomingNewer = ts(incoming.updatedAt) > ts(local.updatedAt);
  const newer = incomingNewer ? incoming : local;
  const older = incomingNewer ? local : incoming;
  const out: Task = { ...newer };
  const occ = mergeOccurrenceState(newer, older);
  if (occ.completedDates) out.completedDates = occ.completedDates; else delete out.completedDates;
  if (occ.snoozedDates) out.snoozedDates = occ.snoozedDates; else delete out.snoozedDates;
  if (occ.cancelledDates) out.cancelledDates = occ.cancelledDates; else delete out.cancelledDates;
  if (occ.occStamps) out.occStamps = occ.occStamps; else delete out.occStamps;
  const members = mergeMemberLists(newer.invitedMembers, older.invitedMembers, ts(newer.updatedAt));
  if (members) out.invitedMembers = members;
  // 3300n: who called a shared task off — per key, the later mark wins, and
  // the fields follow the marks (a lift taken back on one device stays lifted).
  const marks = mergeCancelMarks(newer.cancelMarks, older.cancelMarks);
  if (marks) {
    out.cancelMarks = marks;
    let derived: Task = out;
    for (const [key, mark] of Object.entries(marks)) derived = withCancelMarkApplied(derived, key, mark);
    return derived;
  }
  return out;
}

/** Per-key LWW of two cancel-mark maps (3300n); a mark without a readable `at` never wins. */
function mergeCancelMarks(
  a?: Record<string, TaskCancelMark>,
  b?: Record<string, TaskCancelMark>,
): Record<string, TaskCancelMark> | undefined {
  if (!a && !b) return undefined;
  const out: Record<string, TaskCancelMark> = {};
  for (const src of [a, b]) {
    for (const [k, v] of Object.entries(src ?? {})) {
      if (!v || typeof v !== "object" || !Number.isFinite(Date.parse(v.at))) continue;
      const prev = out[k];
      if (!prev || Date.parse(v.at) > Date.parse(prev.at)) out[k] = v;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** Order-independent comparison of two JSON values (stored task vs. merge). */
function sameJson(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      return Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => [k, norm(o[k])]);
    }
    return v;
  };
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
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
    // 2944 (e9): merged by parts, not whole-task LWW — see `mergeTaskReplicas`.
    // An older replica can still bring a date or a member entry this one lacks.
    const merged = mergeTaskReplicas(all[idx], task);
    if (sameJson(merged, all[idx])) return false;
    all[idx] = merged;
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
      // The stored task is the merge (2944 e9), not necessarily the replica
      // that came in — schedule from what is stored.
      const stored = applied.length ? safeRead<Task>(TASKS_KEY) : [];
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
    applyUpsert: internalSaveTaskList,
    applyRemove: internalRemoveTaskList,
    readState: () => safeRead<TaskListSync>(TASK_LISTS_KEY),
  });
}
