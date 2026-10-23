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
 */
import { logDiag } from "@/app/lib/diagnostics";

export interface CalendarShownInput {
  events: readonly unknown[];
  /** `inMyCalendar` — false = set only for others (5.66), stands only in the group. */
  inMyCalendar: (ev: never) => boolean;
  spaceEvents: readonly { spaceId: string }[];
  layers: readonly { spaceId: string; visible: boolean }[];
  subscriptions: readonly { spaceId: string; visible: boolean }[];
  subscribedEvents: Readonly<Record<string, readonly unknown[]>>;
  invitations: readonly { myStatus?: string }[];
}

export function calendarShownText(i: CalendarShownInput): string {
  const forOthers = i.events.filter((ev) => !i.inMyCalendar(ev as never)).length;
  const layerOf = new Map(i.layers.map((l) => [l.spaceId, l]));
  let houseOff = 0;
  let houseNoLayer = 0;
  for (const se of i.spaceEvents) {
    const layer = layerOf.get(se.spaceId);
    if (!layer) houseNoLayer += 1;
    else if (!layer.visible) houseOff += 1;
  }
  const layersOff = i.layers.filter((l) => !l.visible).length;
  const subsOff = i.subscriptions.filter((s) => !s.visible);
  const subEventsOff = subsOff.reduce((n, s) => n + (i.subscribedEvents[s.spaceId]?.length ?? 0), 0);
  const declined = i.invitations.filter((inv) => inv.myStatus === "declined").length;
  return [
    `own=${i.events.length}`,
    `forOthers=${forOthers}`,
    `house=${i.spaceEvents.length}`,
    `houseLayerOff=${houseOff}`,
    `houseNoLayer=${houseNoLayer}`,
    `layersOff=${layersOff}/${i.layers.length}`,
    `subsOff=${subsOff.length}/${i.subscriptions.length}`,
    `subEventsOff=${subEventsOff}`,
    `invitations=${i.invitations.length}`,
    `declined=${declined}`,
  ].join(" ");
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
  let open = 0, done = 0, snoozed = 0, other = 0, inList = 0, sub = 0, recurring = 0, dueLater = 0;
  for (const t of i.tasks) {
    if (t.status === "open") open += 1;
    else if (t.status === "done") done += 1;
    else if (t.status === "snoozed") snoozed += 1;
    else other += 1;
    if (t.listId) inList += 1;
    if (t.parentTaskId) sub += 1;
    if (t.recurrence) recurring += 1;
    // An open free task with a later due date shows only on that day.
    if (t.status === "open" && !t.listId && !t.parentTaskId && !t.recurrence && t.dueDate && t.dueDate > i.today) dueLater += 1;
  }
  return [
    `tasks=${i.tasks.length}`,
    `open=${open}`,
    `done=${done}`,
    `snoozed=${snoozed}`,
    `otherStatus=${other}`,
    `inList=${inList}`,
    `sub=${sub}`,
    `recurring=${recurring}`,
    `dueLater=${dueLater}`,
    `lists=${i.lists}`,
  ].join(" ");
}

const lastWritten = new Map<string, string>();

/** Writes `ev  detail` to the day probe unless the same text stood there last. */
export function logShownOnce(ev: "calendar shown" | "day tasks shown", detail: string): void {
  if (lastWritten.get(ev) === detail) return;
  lastWritten.set(ev, detail);
  logDiag("day", ev, detail);
}
