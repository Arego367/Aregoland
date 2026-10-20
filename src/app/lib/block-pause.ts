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
 * Purely computational: no storage, no browser.
 */
import type { CalendarEvent, TimeBlock, TimeBlockException } from "@/app/types";
import { blockDays } from "@/app/lib/block-substitute";
import { expandEventSegments, shiftDate, toMinutes } from "@/app/lib/event-span";
import { parseDate } from "@/app/lib/calendar-grid";

/** The block's days (YYYY-MM-DD) inside the pause, on the block's weekdays only. */
function pauseDays(block: TimeBlock, ex: TimeBlockException): string[] {
  const days = blockDays(block);
  const out: string[] = [];
  // A pause made from an appointment covers at most its span; the cap only
  // keeps a broken range from running on.
  for (let d = ex.startDate, i = 0; d <= ex.endDate && i < 366; d = shiftDate(d, 1), i++) {
    const js = parseDate(d).getDay();
    if (days.includes(js === 0 ? 6 : js - 1)) out.push(d);
  }
  return out;
}

/**
 * Does the appointment take up the block's window on this day? Read from the
 * block's own window and weekdays — never from what stands there that day, or
 * the pause itself would hide the answer. Made only for others (5.66) it is
 * not my time and holds nothing.
 */
export function eventHoldsBlockDay(ev: CalendarEvent, block: TimeBlock, date: string): boolean {
  if (ev.organizerAttending === false) return false;
  const start = toMinutes(block.startTime);
  const end = toMinutes(block.endTime);
  return expandEventSegments(ev, date, date).some((seg) => seg.startMin < end && seg.endMin > start);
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
  let changed = false;
  const out = blocks.map((block) => {
    if (!block.exceptions?.some((ex) => ex.eventId)) return block;
    let blockChanged = false;
    const exceptions: TimeBlockException[] = [];
    for (const ex of block.exceptions) {
      const before = ex.eventId ? prevById.get(ex.eventId) : undefined;
      const now = ex.eventId ? nextById.get(ex.eventId) : undefined;
      if (!ex.eventId || !before || before === now) {
        exceptions.push(ex);
        continue;
      }
      const days = pauseDays(block, ex);
      if (now && days.some((d) => eventHoldsBlockDay(now, block, d))) {
        exceptions.push(ex);
        continue;
      }
      blockChanged = true;
      const heir = next.find((e) => e.id !== ex.eventId && days.some((d) => eventHoldsBlockDay(e, block, d)));
      if (heir) exceptions.push({ ...ex, eventId: heir.id });
    }
    if (!blockChanged) return block;
    changed = true;
    return { ...block, exceptions: exceptions.length > 0 ? exceptions : undefined };
  });
  return changed ? out : null;
}
