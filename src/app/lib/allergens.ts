/**
 * The 14 EU allergens (Regulation 1169/2011, Annex II) and how Kochen spots
 * them in a recipe — by the ingredient names, nothing else (0.1.106).
 *
 * The match is a word list, so it only knows what it lists: Settings › Kochen ›
 * Allergien says so ("prüfe selbst"). It errs towards marking: a compound word
 * that holds a listed stem („Haselnussmus") counts. The few compounds where
 * that would be plainly wrong („Kokosmilch") stand in `NOT`.
 */

import { cookingAsk } from "@/app/lib/core/cooking-core";

export type AllergenKey =
  | "gluten"
  | "crustaceans"
  | "egg"
  | "fish"
  | "peanuts"
  | "soy"
  | "milk"
  | "nuts"
  | "celery"
  | "mustard"
  | "sesame"
  | "sulphites"
  | "lupin"
  | "molluscs";

/** In the order of the regulation — the order of the pills in the settings. */
export const ALLERGEN_KEYS: readonly AllergenKey[] = [
  "gluten", "crustaceans", "egg", "fish", "peanuts", "soy", "milk",
  "nuts", "celery", "mustard", "sesame", "sulphites", "lupin", "molluscs",
];

/**
 * Since 4460g the word list and the match are card 14's part `text` in the
 * core (`core/src/cards/cooking/text.rs`, its letters `letters.rs`); this file
 * keeps the keys the settings show and asks the core.
 */

/** The allergens one ingredient name carries, as far as the list knows. */
export function allergensOfIngredient(name: string): AllergenKey[] {
  return JSON.parse(cookingAsk<string>("text", { q: "allergens", name: JSON.stringify(name) })) as AllergenKey[];
}

/** The allergens of a whole recipe (each once, in regulation order). */
export function allergensOfIngredients(names: readonly string[]): AllergenKey[] {
  return JSON.parse(cookingAsk<string>("text", { q: "allergensAll", names: JSON.stringify(names) })) as AllergenKey[];
}
