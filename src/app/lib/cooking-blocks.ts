/**
 * „Als Zeitblöcke in Alltag" (0.1.106): the meals of Settings › Kochen stand
 * as time blocks of the type „Essen" in Alltag › Tage, one per meal with
 * times, every day.
 *
 * Kochen owns these blocks: their id is `cooking-meal-<meal id>`, and they are
 * rebuilt from the meals whenever the meals or the switch change — on the
 * device where the change was made; the blocks travel to the other devices
 * like every block (`cal_block`). A changed time is changed at the meal
 * („Stift an der Mahlzeit"), which is what the Wochenansicht says next to them.
 *
 * 3642aa: the plan runs in the core (card 14, `core/src/cards/cooking/blocks.rs`);
 * reading and storing Alltag's blocks and the names stay here. 4460ci: whether
 * a block is Kochen's is the core's too (its id prefix lives there once).
 */

import type { TimeBlock } from "@/app/types";
import { loadTimeBlocks, persistTimeBlockList } from "@/app/lib/time-blocks-store";
import type { CookingMeal, CookingSettings } from "@/app/lib/cooking-settings";
import { cookingAsk } from "@/app/lib/core/cooking-core";

/** Is this block one that Kochen keeps? */
export function isCookingMealBlock(block: Pick<TimeBlock, "id">): boolean {
  return cookingAsk<boolean>("blocks", { q: "isMeal", id: JSON.stringify(block.id) });
}

/**
 * The block list as it should stand: other blocks untouched and in place,
 * Kochen's blocks updated where they stand, new ones appended, gone ones
 * dropped. Pure — `syncMealTimeBlocks` stores it. The plan is the core's; it
 * asks for the names of the meals it lays (`nameOf`, the labels).
 */
export function mealBlocksPlan(
  current: TimeBlock[],
  settings: Pick<CookingSettings, "meals" | "mealBlocks">,
  nameOf: (meal: CookingMeal) => string,
): TimeBlock[] {
  const names: Record<number, string | null> = {};
  for (;;) {
    const done = cookingAsk<{ plan: string } | { need: number[] }>("blocks", {
      q: "plan", current: JSON.stringify(current), settings: JSON.stringify(settings), names,
    });
    if (!("need" in done)) return JSON.parse(done.plan) as TimeBlock[];
    for (const i of done.need) names[i] = JSON.stringify(nameOf(settings.meals[i])) ?? null;
  }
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
