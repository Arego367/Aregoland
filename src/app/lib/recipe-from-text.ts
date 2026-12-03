/**
 * Kochen „Von einem Foto" (0.1.106): the text read from a recipe photo
 * (`photo-text.ts`, 0.1.114) turned into name, ingredients and steps. Pure —
 * the building block reads, this file only understands a recipe.
 *
 * Recognised: headings „Zutaten" / „Zubereitung" (also „Anleitung", „So
 * geht's"); without them, lines that begin with an amount are ingredients and
 * what follows is preparation. An amount the engine read with low confidence
 * is listed in `uncertainIds` — the form marks it to be checked.
 */

import { newIngredientId } from "@/app/lib/recipes";
import type { ImportedRecipe } from "@/app/lib/recipe-import";
import type { PhotoTextResult } from "@/app/lib/photo-text";
import { cookingAsk } from "@/app/lib/core/cooking-core";

export interface PhotoRecipe extends ImportedRecipe {
  /** Ingredient ids whose amount was read uncertainly. */
  uncertainIds: string[];
}

/**
 * Since 4460g the rules are card 14's part `text` in the core
 * (`core/src/cards/cooking/text.rs`); the new ingredients' ids are drawn here,
 * one per ingredient line in order, when the core names how many it needs.
 */
export function recipeFromPhotoText(result: PhotoTextResult): PhotoRecipe | null {
  const ids: string[] = [];
  for (;;) {
    const done = cookingAsk<{ recipe: string } | { need: number }>("text", { q: "photo", result: JSON.stringify(result), ids });
    if ("recipe" in done) return JSON.parse(done.recipe) as PhotoRecipe | null;
    while (ids.length < done.need) ids.push(newIngredientId());
  }
}
