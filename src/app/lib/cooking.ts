/**
 * Kochen (0.1.106) — the pure rules behind the recipe list, the recipe page and
 * the saved filters. No storage, no UI: `CookingScreen` and the tests call these.
 *
 * Since 4460h the rules are card 14's part `rules` in the core
 * (`core/src/cards/cooking/rules.rs`); this file keeps the types and constants
 * and asks the core. The order by name is the locale's collation, which only
 * the web has: it hands in each recipe's rank in that order.
 */

import type { Recipe, RecipeIngredient } from "@/app/types";
import type { AllergenKey } from "@/app/lib/allergens";
import type { CookingFilter, CookingMeal, CookingSettings } from "@/app/lib/cooking-settings";
import { cookingAsk } from "@/app/lib/core/cooking-core";

/** For how many persons a recipe is written when it does not say. */
export const DEFAULT_SERVINGS = 4;
export const MAX_SERVINGS = 24;

/** One rule asked of the core: arguments as JSON text, the answer back as a value (`null` = `undefined`). */
function ask<T>(q: string, args: Record<string, unknown>): T {
  const question: Record<string, unknown> = { q };
  for (const [k, v] of Object.entries(args)) question[k] = JSON.stringify(v);
  const answer = cookingAsk<string | null>("rules", question);
  return (answer === null ? undefined : JSON.parse(answer)) as T;
}

export function servingsOf(recipe: Recipe): number {
  return ask("servings", { recipe });
}

/** The person's allergens this recipe holds, read from its ingredient names. */
export function myAllergensIn(recipe: Recipe, mine: readonly AllergenKey[]): AllergenKey[] {
  return ask("mine", { recipe, mine });
}

/** Does a recipe fit a saved filter? `null` = „Alle Rezepte". */
export function recipeFits(recipe: Recipe, filter: CookingFilter | null, mine: readonly AllergenKey[]): boolean {
  return ask("fits", { recipe, filter, mine });
}

/** Name or ingredient holds the search word (case and accents as typed, locale-aware lower case). */
export function recipeMatches(recipe: Recipe, query: string): boolean {
  return ask("matches", { recipe, query });
}

/** Each recipe's place by name in the locale's order (equal names, equal places). */
function nameRanks(recipes: readonly Recipe[], locale?: string): number[] {
  const names = recipes.map((r) => String(r?.name));
  if (names.length < 2) return names.map(() => 0);
  const collator = new Intl.Collator(locale);
  const rank = new Map<string, number>();
  let place = -1;
  let prev = "";
  [...new Set(names)].sort(collator.compare).forEach((n, i) => {
    if (i === 0 || collator.compare(prev, n) !== 0) place++;
    rank.set(n, place);
    prev = n;
  });
  return names.map((n) => rank.get(n) as number);
}

/** The list as the person sees it: filter, search, then favourites first (if wanted) and by name. */
export function visibleRecipes(
  recipes: readonly Recipe[],
  filter: CookingFilter | null,
  settings: Pick<CookingSettings, "allergens" | "view">,
  query: string,
  locale?: string,
): Recipe[] {
  const question: Record<string, unknown> = { q: "visible", ranks: nameRanks(recipes, locale) };
  for (const [k, v] of Object.entries({ recipes, filter, settings, query })) question[k] = JSON.stringify(v);
  return JSON.parse(cookingAsk<string>("rules", question)) as Recipe[];
}

export interface MealSection {
  /** The meal, or `null` for „Ohne Mahlzeit". */
  meal: CookingMeal | null;
  recipes: Recipe[];
}

/**
 * Grouped by meal in the order of Settings › Kochen › Mahlzeiten. A recipe with
 * two meals stands under both; one without a known meal stands last.
 */
export function sectionsByMeal(list: readonly Recipe[], meals: readonly CookingMeal[]): MealSection[] {
  return ask("sections", { list, meals });
}

/**
 * Scale the leading number of a free-text amount („500 g" × 1.5 → „750 g").
 * From 1000 ml or g up the amount rolls over to l or kg („500 ml" × 2 → „1 l").
 * A count unit follows the new number („1 Prise" × 2 → „2 Prisen").
 * Amounts without a leading number („eine Prise") stay as they are.
 */
export function scaleAmount(amount: string, factor: number): string {
  const answer = cookingAsk<string | null>("rules", { q: "scale", amount: JSON.stringify(amount), factor: String(factor) });
  return (answer === null ? undefined : JSON.parse(answer)) as string;
}

/** The units every ingredient offers, in the form's order (5262); labels in `cooking.unit.<key>`. */
export const RECIPE_UNIT_KEYS = ["g", "kg", "ml", "l", "tsp", "tbsp", "pinch", "piece", "bunch", "pack", "can"] as const;
export type RecipeUnitKey = (typeof RECIPE_UNIT_KEYS)[number];

/**
 * An amount text split for the form (5262): the leading number („500",
 * „1,5", „1/2") and the rest as the unit („g", „Dose (400 g)"). An amount
 * without a leading number is all unit („eine Prise") — nothing is lost.
 */
export function splitAmount(amount: string | undefined): { number: string; unit: string } {
  return ask("split", { amount });
}

/** Number and unit back into the one amount text („500 g"); both empty = no amount. */
export function joinAmount(number: string, unit: string): string {
  return ask("join", { number, unit });
}

export interface ShopGroup {
  /** The shop, or `""` for „Egal wo". */
  shop: string;
  ingredients: RecipeIngredient[];
}

/** Ingredients grouped by shop in the order of „Meine Läden"; unknown shops after, „Egal wo" last. */
export function ingredientsByShop(ingredients: readonly RecipeIngredient[], shops: readonly string[]): ShopGroup[] {
  return ask("shops", { ingredients, shops });
}

/** kcal for one serving, rounded to tens — `null` when no ingredient carries kcal. */
export function kcalPerServing(recipe: Recipe): number | null {
  return ask("kcal", { recipe });
}

/** How many recipes fit a filter — the count in the filter sheet and the editor. */
export function countFitting(recipes: readonly Recipe[], filter: CookingFilter | null, mine: readonly AllergenKey[]): number {
  return ask("count", { recipes, filter, mine });
}

/** `YYYY-MM-DD` shifted by whole days (calendar days). */
export function addDaysIso(iso: string, days: number): string {
  return ask("addDays", { iso, days });
}

/**
 * What planning these recipes does to the shopping list: how many distinct
 * ingredients go onto it and how many are skipped because they are „da" in
 * Vorräte (`stocked` holds normalised names). The message after „Eintragen"
 * and „Zutaten der Woche einkaufen".
 */
export function shoppingEffect(recipes: readonly Recipe[], stocked: ReadonlySet<string>): { onList: number; inStock: number } {
  return ask("effect", { recipes, stocked: stocked == null ? stocked : [...stocked] });
}
