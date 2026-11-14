import { reminderMinuteOfDay, type TaskReminder } from "@/app/types";

// ── A task's reminder rows (4894, card 0.1.119: as the appointment's) ──────
// The editor's form rows (screen code, beside `task-photos.ts`); the rules
// that plan the reminders are the core's.
//
// One row of „Erinnerung": what it counts from and its time. A task has a day
// and no time, so the choices are days: on the due date, 1 day / 1 week
// before, „Eigene" (n days or weeks before) or one fixed day. The rule the
// task keeps is a `TaskReminder` (`leadDays` / `onDate`); the reminder plan
// in the core (`cards/day/reminders.rs`) reads every row.

/** 09:00 — a new row's time. */
export const DEFAULT_REMINDER_MINUTES = 9 * 60;

export type ReminderChoice = "due" | "day1" | "week1" | "custom" | "date";
export interface ReminderRow {
  key: string;
  choice: ReminderChoice;
  minutes: number;
  customN: number;
  customUnit: "days" | "weeks";
  date: string;
}

let reminderRowSeq = 0;
export function newReminderRow(): ReminderRow {
  reminderRowSeq += 1;
  return { key: `rem-${reminderRowSeq}`, choice: "due", minutes: DEFAULT_REMINDER_MINUTES, customN: 2, customUnit: "days", date: "" };
}

/** A saved rule as its row (an old single `reminder` reads as „Am Fälligkeitstag"). */
export function ruleToRow(r: TaskReminder): ReminderRow {
  const row = { ...newReminderRow(), minutes: reminderMinuteOfDay(r) };
  if (r.onDate) return { ...row, choice: "date", date: r.onDate };
  const lead = Math.max(0, Math.floor(r.leadDays ?? 0));
  if (lead === 0) return row;
  if (lead === 1) return { ...row, choice: "day1" };
  if (lead === 7) return { ...row, choice: "week1" };
  return lead % 7 === 0
    ? { ...row, choice: "custom", customN: lead / 7, customUnit: "weeks" }
    : { ...row, choice: "custom", customN: lead, customUnit: "days" };
}

/** A row as the rule the task keeps. */
export function rowToRule(row: ReminderRow): TaskReminder {
  const base: TaskReminder = { atMinutes: row.minutes, channel: "push" };
  switch (row.choice) {
    case "date": return { ...base, onDate: row.date };
    case "day1": return { ...base, leadDays: 1 };
    case "week1": return { ...base, leadDays: 7 };
    case "custom": {
      const n = Math.max(1, Math.floor(row.customN));
      return { ...base, leadDays: row.customUnit === "weeks" ? n * 7 : n };
    }
    default: return base;
  }
}

/**
 * What the task saves of its rows: a row that counts from the due date only
 * with one, a row on its own day only with its date; `reminder` is the first
 * plain due-date row, for devices that read only one.
 */
export function savedTaskReminders(rows: readonly ReminderRow[], hasDueDate: boolean): { reminders?: TaskReminder[]; reminder?: TaskReminder } {
  const rules = rows.filter((r) => (r.choice === "date" ? !!r.date : hasDueDate)).map(rowToRule);
  return {
    reminders: rules.length > 0 ? rules : undefined,
    reminder: rules.find((r) => !r.leadDays && !r.onDate),
  };
}
