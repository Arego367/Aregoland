/**
 * The cancel mark of a SHARED task (3300n) — pure, no storage, so that
 * `tasks.ts` (apply) and `tasks-sync.ts` (merge between own devices) share
 * one rule without importing each other.
 */
import type { Task, TaskCancelMark } from "@/app/types";

/** The key of a cancel mark: the occurrence date, or `"*"` for a one-off task (3300n). */
export const CANCEL_MARK_ONE_OFF = "*";

/**
 * A cancel mark's effect on the task's own fields: a call-off sets
 * `cancelledAt` (one-off) or `cancelledDates[date]`, a lift removes it. Pure.
 */
export function withCancelMarkApplied(task: Task, key: string, mark: TaskCancelMark): Task {
  if (key === CANCEL_MARK_ONE_OFF) {
    if (mark.lifted) {
      const { cancelledAt: _gone, ...rest } = task;
      return rest;
    }
    return { ...task, cancelledAt: mark.at };
  }
  const dates = { ...(task.cancelledDates ?? {}) };
  if (mark.lifted) delete dates[key];
  else dates[key] = mark.at;
  return { ...task, cancelledDates: Object.keys(dates).length > 0 ? dates : undefined };
}
