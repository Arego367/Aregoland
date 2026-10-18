/**
 * „Als Zeitblöcke in Alltag" (0.1.106): the meals of Settings › Kochen stand
 * as time blocks of the type „Essen" in Alltag › Tage, one per meal with
 * times, every day.
 *
 * Kochen owns these blocks: their id is `cooking-meal-<meal id>`, and they are
 * rebuilt from the meals whenever the meals or the switch change — on the
 * device where the change was made; the blocks travel to the other devices
 * like every block (`cal_block`). A changed time is changed at the meal
 * („Stift an der Mahlzeit"), which is what the Tage-Ansicht says next to them.
 */

import type { TimeBlock } from "@/app/types";
import { loadTimeBlocks, persistTimeBlockList } from "@/app/lib/time-blocks-store";
import type { CookingMeal, CookingSettings } from "@/app/lib/cooking-settings";

const PREFIX = "cooking-meal-";
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

export function mealBlockId(mealId: string): string {
  return PREFIX + mealId;
}

/** Is this block one that Kochen keeps? */
export function isCookingMealBlock(block: Pick<TimeBlock, "id">): boolean {
  return block.id.startsWith(PREFIX);
}

/**
 * The block list as it should stand: other blocks untouched and in place,
 * Kochen's blocks updated where they stand, new ones appended, gone ones
 * dropped. Pure — `syncMealTimeBlocks` stores it.
 */
export function mealBlocksPlan(
  current: TimeBlock[],
  settings: Pick<CookingSettings, "meals" | "mealBlocks">,
  nameOf: (meal: CookingMeal) => string,
): TimeBlock[] {
  const wanted = new Map<string, CookingMeal>();
  if (settings.mealBlocks) {
    for (const m of settings.meals) if (m.from && m.to && m.from < m.to) wanted.set(mealBlockId(m.id), m);
  }
  const shape = (m: CookingMeal, base?: TimeBlock): TimeBlock => ({
    ...(base ?? { id: mealBlockId(m.id), isInterruptible: true, priority: 0 }),
    name: nameOf(m),
    daysOfWeek: EVERY_DAY,
    startTime: m.from!,
    endTime: m.to!,
    blockType: "meal",
  });
  const out: TimeBlock[] = [];
  for (const b of current) {
    if (!isCookingMealBlock(b)) { out.push(b); continue; }
    const m = wanted.get(b.id);
    if (!m) continue;
    out.push(shape(m, b));
    wanted.delete(b.id);
  }
  for (const m of wanted.values()) out.push(shape(m));
  return out;
}

/** Bring Alltag's blocks in line with the meals. Only stores and sends what changed. */
export function syncMealTimeBlocks(
  settings: Pick<CookingSettings, "meals" | "mealBlocks">,
  nameOf: (meal: CookingMeal) => string,
): void {
  const current = loadTimeBlocks();
  const next = mealBlocksPlan(current, settings, nameOf);
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  persistTimeBlockList(next);
}
