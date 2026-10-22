/**
 * The cap of the „Aufgaben" card in Alltag (5 Day Module.md 5.59): at most
 * `max` open tasks stand as cards, the rest behind the „+N weitere" row, which
 * unfolds them (3576). The items come sorted by priority already.
 */

import type { Task } from "@/app/types";
import { parseTaskOccurrenceId } from "@/app/lib/tasks";

/** Split the open tasks into the ones shown and the ones behind the row. */
export function splitAtCap<T>(open: readonly T[], max: number): { shown: T[]; behind: T[] } {
  return { shown: open.slice(0, max), behind: open.slice(max) };
}

/**
 * Whether the task with `taskId` is among `items`. Asked of the tasks behind
 * the row: then the row opens by itself, so a task just made never vanishes
 * into a count (Support #115). A series counts by its day's occurrence
 * (`master@date`).
 */
export function includesTask(items: readonly Pick<Task, "id">[], taskId: string): boolean {
  return items.some((item) => (parseTaskOccurrenceId(item.id)?.masterId ?? item.id) === taskId);
}
