/**
 * 3634 — what the calendar and the day hold, and what of it they hide.
 *
 * Support #136 (Aras, Windows web app): „Mir fehlen Termine und Aufgaben".
 * The recording showed 36 appointments and 9 tasks in the reminder plan, but
 * nothing said whether a missing one was not on the device at all (sync) or
 * lay there and was hidden by a view rule (house layer off, „nur für andere",
 * declined, due on a later day). These lines say it — counts only, no titles,
 * no ids. Written to the `day` probe when a screen opens and whenever a count
 * changes; the same text twice is written once.
 *
 * 3897a: the two count lines run in the core (card 5,
 * `core/src/cards/day/frame.rs`; „set only for others" is the event store's
 * `inMyCalendar` there); this file is the adapter. Writing to the probe stays
 * here.
 */
import { logDiag } from "@/app/lib/diagnostics";
import { askDay } from "@/app/lib/day-core";

export interface CalendarShownInput {
  events: readonly unknown[];
  spaceEvents: readonly { spaceId: string }[];
  layers: readonly { spaceId: string; visible: boolean }[];
  invitations: readonly { myStatus?: string }[];
}

export function calendarShownText(i: CalendarShownInput): string {
  return askDay<string>("frame", "shownCalendar", { events: i.events, spaceEvents: i.spaceEvents, layers: i.layers, invitations: i.invitations });
}

export interface DayTasksShownInput {
  tasks: readonly {
    status: string;
    dueDate?: string;
    listId?: string;
    parentTaskId?: string;
    recurrence?: unknown;
  }[];
  lists: number;
  /** Local `YYYY-MM-DD`. */
  today: string;
}

export function dayTasksShownText(i: DayTasksShownInput): string {
  return askDay<string>("frame", "shownTasks", { tasks: i.tasks, lists: i.lists, today: i.today });
}

const lastWritten = new Map<string, string>();

/** Writes `ev  detail` to the day probe unless the same text stood there last. */
export function logShownOnce(ev: "calendar shown" | "day tasks shown", detail: string): void {
  if (lastWritten.get(ev) === detail) return;
  lastWritten.set(ev, detail);
  logDiag("day", ev, detail);
}
