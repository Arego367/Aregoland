/**
 * The cancelled appointment as a calendar entry (2076, 0.1.68) — the Nachklang
 * at its day and time, until the cancellation is over there.
 *
 * Same form as the done-task bridge (`calendar-done-tasks-bridge.ts`): a
 * display-only entry with its own id prefix, merged into the calendar's day map
 * and recognised by the views at that prefix. It is never stored as an event and
 * never takes part in anything an event does — no reminder, no conflict, no drag.
 *
 * 3897a: the entry and its id run in the core (card 5,
 * `core/src/cards/day/frame.rs`); this file is the adapter.
 */

import type { DisplayEvent } from "@/app/lib/event-span";
import type { ShownEcho } from "@/app/lib/withdrawal-echo";
import { askDay } from "@/app/lib/day-core";

/** The appointment id behind a Nachklang entry; `null` for any other entry. */
export function parseWithdrawnEventId(id: string): string | null {
  return askDay<string | null>("frame", "withdrawnId", { id });
}

/** One display entry per cancelled appointment still on its way. */
export function withdrawnCalendarEntries(echoes: readonly ShownEcho[]): DisplayEvent[] {
  return askDay<DisplayEvent[]>("frame", "withdrawn", { echoes });
}
