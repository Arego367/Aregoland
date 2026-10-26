/**
 * Short spoken form of a weekday selection for a collapsed summary line
 * (2840, variant C): every day -> `everyDay`, runs of three or more
 * consecutive days -> a range ("Mo–Fr"), the rest as single short names.
 * Indices are 0 = first weekday of `shortNames` (Monday) … 6.
 *
 * 3897a: the rule runs in the core (card 5, `core/src/cards/day/frame.rs`);
 * the names come from here (`t()`).
 */
import { askDay } from "@/app/lib/day-core";

export function compactWeekdays(selected: readonly number[], shortNames: readonly string[], everyDay: string): string {
  return askDay<string>("frame", "weekdays", { selected, shortNames, everyDay });
}
