/**
 * The cancelled appointment as a calendar entry (2076, 0.1.68) — the Nachklang
 * at its day and time, until the cancellation is over there.
 *
 * Same form as the done-task bridge (`calendar-done-tasks-bridge.ts`): a
 * display-only entry with its own id prefix, merged into the calendar's day map
 * and recognised by the views at that prefix. It is never stored as an event and
 * never takes part in anything an event does — no reminder, no conflict, no drag.
 */

import type { DisplayEvent } from "@/app/lib/event-span";
import type { EventEcho, ShownEcho } from "@/app/lib/withdrawal-echo";

const WITHDRAWN_EVENT_PREFIX = "withdrawn-event:";

export function isWithdrawnEventId(id: string): boolean {
  return id.startsWith(WITHDRAWN_EVENT_PREFIX);
}

/** The appointment id behind a Nachklang entry; `null` for any other entry. */
export function parseWithdrawnEventId(id: string): string | null {
  return isWithdrawnEventId(id) ? id.slice(WITHDRAWN_EVENT_PREFIX.length) || null : null;
}

/** One display entry per cancelled appointment still on its way. */
export function withdrawnCalendarEntries(echoes: readonly ShownEcho[]): DisplayEvent[] {
  return echoes
    .filter((e): e is ShownEcho<EventEcho> => e.object === "event")
    .map((e) => ({
      id: `${WITHDRAWN_EVENT_PREFIX}${e.id}`,
      title: e.title,
      date: e.date,
      startTime: e.startTime,
      duration: e.duration,
      customDurationMinutes: e.customDurationMinutes,
      reminder: "none",
      color: "",
      withdrawal: e.state,
    }));
}
