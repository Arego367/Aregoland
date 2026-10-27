/**
 * The cap of the „Aufgaben" card in Alltag (5 Day Module.md 5.59): at most
 * `max` open tasks stand as cards, the rest behind the „+N weitere" row, which
 * unfolds them (3576). The items come sorted by priority already.
 *
 * 3897b: both rules run in the core (card 5, `core/src/cards/day/tasks.rs`);
 * this file is the adapter.
 */

import type { Task } from "@/app/types";
import { askDay } from "@/app/lib/day-core";

type Asked<T> = { ret: T };

/** Split the open tasks into the ones shown and the ones behind the row. */
export function splitAtCap<T>(open: readonly T[], max: number): { shown: T[]; behind: T[] } {
  return askDay<Asked<{ shown: T[]; behind: T[] }>>("tasks", "cap", { open, max }).ret;
}

/**
 * Whether the task with `taskId` is among `items`. Asked of the tasks behind
 * the row: then the row opens by itself, so a task just made never vanishes
 * into a count (Support #115). A series counts by its day's occurrence
 * (`master@date`).
 */
export function includesTask(items: readonly Pick<Task, "id">[], taskId: string): boolean {
  return askDay<Asked<boolean>>("tasks", "includes", { items, taskId }).ret;
}
