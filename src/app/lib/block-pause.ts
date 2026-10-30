/**
 * A time-block pause follows the appointment it was made for (3485, 5.10.2).
 *
 * „Ja, pausieren" in the appointment form lays an exception („Urlaub /
 * Auszeit") on the block for the appointment's days and ties it to the
 * appointment (`TimeBlockException.eventId`). Before 3485 nothing tied the
 * two: deleting the appointment left the block gone for that day, and only
 * removing the pause by hand brought it back.
 *
 * Whenever the own appointment list changes, {@link reconcileEventPauses}
 * looks at the pauses whose appointment changed: still on one of the pause's
 * days inside the block's window → it stays. Otherwise another appointment
 * that holds the block's window on one of those days takes it over — the
 * block coming back would cross it. Nobody left → the pause goes, the block
 * stands there again. Hand-made pauses (no `eventId`) are never touched.
 *
 * 4025: the rule runs in the core (card 5 part 8, part `blocks`,
 * `core/src/cards/day/blocks.rs`); this file is the adapter. The web compared
 * an appointment before and after with `===`; the adapter names the ones
 * handed over unchanged (`same`), and an unchanged block keeps its object.
 */
import type { CalendarEvent, TimeBlock } from "@/app/types";
import { askDay } from "@/app/lib/day-core";

/**
 * Does the appointment take up the block's window on this day? Read from the
 * block's own window and weekdays — never from what stands there that day, or
 * the pause itself would hide the answer. Made only for others (5.66) it is
 * not my time and holds nothing.
 */
export function eventHoldsBlockDay(ev: CalendarEvent, block: TimeBlock, date: string): boolean {
  return askDay("blocks", "holds", { ev, block, date });
}

/**
 * The blocks after an appointment change from `prev` to `next`, or `null` when
 * no pause has to follow. Only pauses whose appointment stood in `prev` and is
 * gone or changed in `next` are looked at — an appointment that has not
 * arrived from another device yet must not cost its pause.
 */
export function reconcileEventPauses(
  blocks: TimeBlock[],
  prev: CalendarEvent[],
  next: CalendarEvent[],
): TimeBlock[] | null {
  const prevById = new Map(prev.map((e) => [e.id, e] as const));
  const nextById = new Map(next.map((e) => [e.id, e] as const));
  const same = [...prevById.keys()].filter((id) => prevById.get(id) === nextById.get(id));
  const r = askDay<(TimeBlock | null)[] | null>("blocks", "reconcile", { blocks, prev, next, same });
  return r === null ? null : r.map((b, i) => b ?? blocks[i]);
}
