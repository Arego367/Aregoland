import { taskReminderRow, taskReminderRule, taskReminderRules, type TaskReminderFields } from "@/app/lib/tasks";
import type { TaskReminder } from "@/app/types";

// ── A task's reminder rows (4894, card 0.1.119: as the appointment's) ──────
// The editor's form rows (screen code, beside `task-photos.ts`): a row and
// the key React tells it by. How a stored rule reads as a row, a row as the
// rule and what the task keeps of them is the core's
// (`cards/day/task_editor.rs`, 4477qz), the same for the native page.

/** 09:00 — a new row's time. */
export const DEFAULT_REMINDER_MINUTES = 9 * 60;

export type ReminderChoice = TaskReminderFields["choice"];
export interface ReminderRow extends TaskReminderFields {
  key: string;
}

let reminderRowSeq = 0;
const keyed = (row: TaskReminderFields): ReminderRow => {
  reminderRowSeq += 1;
  return { key: `rem-${reminderRowSeq}`, ...row };
};

export const newReminderRow = (): ReminderRow => keyed(taskReminderRow());

/** A saved rule as its row (an old single `reminder` reads as „Am Fälligkeitstag"). */
export const ruleToRow = (r: TaskReminder): ReminderRow => keyed(taskReminderRow(r));

/** A row as the rule the task keeps. */
export const rowToRule = (row: ReminderRow): TaskReminder => taskReminderRule(row);

/** What the task saves of its rows. */
export const savedTaskReminders = (
  rows: readonly ReminderRow[],
  hasDueDate: boolean,
): { reminders?: TaskReminder[]; reminder?: TaskReminder } => taskReminderRules(rows, hasDueDate);
