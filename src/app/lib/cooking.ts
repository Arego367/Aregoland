/**
 * Kochen (0.1.106) — the pure rules behind the recipe list, the recipe page and
 * the saved filters. No storage, no UI: `CookingScreen` and the tests call these.
 */

import type { Recipe, RecipeIngredient } from "@/app/types";
import { allergensOfIngredients, type AllergenKey } from "@/app/lib/allergens";
import type { CookingFilter, CookingMeal, CookingSettings } from "@/app/lib/cooking-settings";

/** For how many persons a recipe is written when it does not say. */
export const DEFAULT_SERVINGS = 4;
export const MAX_SERVINGS = 24;

export function servingsOf(recipe: Recipe): number {
  const n = recipe.servings;
  return typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.min(MAX_SERVINGS, Math.round(n)) : DEFAULT_SERVINGS;
}

/** The person's allergens this recipe holds, read from its ingredient names. */
export function myAllergensIn(recipe: Recipe, mine: readonly AllergenKey[]): AllergenKey[] {
  if (mine.length === 0) return [];
  return allergensOfIngredients((recipe.ingredients ?? []).map((i) => i.name)).filter((a) => mine.includes(a));
}

/** Does a recipe fit a saved filter? `null` = „Alle Rezepte". */
export function recipeFits(recipe: Recipe, filter: CookingFilter | null, mine: readonly AllergenKey[]): boolean {
  if (!filter) return true;
  if (filter.favoritesOnly && !recipe.favorite) return false;
  const meals = recipe.meals ?? [];
  if (filter.meals.length > 0 && !filter.meals.some((id) => meals.includes(id))) return false;
  const sorts = recipe.sorts ?? [];
  if (!filter.sorts.every((id) => sorts.includes(id))) return false;
  if (filter.withoutMyAllergens && myAllergensIn(recipe, mine).length > 0) return false;
  // „Nur eigene" = written by hand; „Nur aus dem Netz" = from a link or a collection.
  if (filter.origin === "own" && recipe.source) return false;
  if (filter.origin === "net" && !recipe.source) return false;
  return true;
}

/** Name or ingredient holds the search word (case and accents as typed, locale-aware lower case). */
export function recipeMatches(recipe: Recipe, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  if (recipe.name.toLocaleLowerCase().includes(q)) return true;
  return (recipe.ingredients ?? []).some((i) => i.name.toLocaleLowerCase().includes(q));
}

/** The list as the person sees it: filter, search, then favourites first (if wanted) and by name. */
export function visibleRecipes(
  recipes: readonly Recipe[],
  filter: CookingFilter | null,
  settings: Pick<CookingSettings, "allergens" | "view">,
  query: string,
  locale?: string,
): Recipe[] {
  const list = recipes.filter((r) => recipeFits(r, filter, settings.allergens) && recipeMatches(r, query));
  return list.sort((a, b) => {
    if (settings.view.favoritesFirst && !!a.favorite !== !!b.favorite) return a.favorite ? -1 : 1;
    return a.name.localeCompare(b.name, locale);
  });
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
  const known = new Set(meals.map((m) => m.id));
  const out: MealSection[] = [];
  for (const meal of meals) {
    const inIt = list.filter((r) => (r.meals ?? []).includes(meal.id));
    if (inIt.length > 0) out.push({ meal, recipes: inIt });
  }
  const none = list.filter((r) => !(r.meals ?? []).some((id) => known.has(id)));
  if (none.length > 0) out.push({ meal: null, recipes: none });
  return out;
}

/** Small units that roll over to the next one from 1000 up („1000 ml" → „1 l"). */
const UNIT_ROLLOVER: Record<string, string> = { ml: "l", g: "kg" };

/**
 * Count units whose word changes with the number („1 Prise", „2 Prisen"). The
 * amount is free text in the person's own words, so only the common German and
 * English words are known; units that keep their form („2 Bund", „2 Stück",
 * „2 Blatt", „2 EL") are not listed and stay as typed.
 */
const UNIT_PLURALS: ReadonlyArray<readonly [string, string]> = [
  ["Prise", "Prisen"], ["Zehe", "Zehen"], ["Scheibe", "Scheiben"], ["Dose", "Dosen"],
  ["Packung", "Packungen"], ["Tasse", "Tassen"], ["Flasche", "Flaschen"], ["Knolle", "Knollen"],
  ["Stange", "Stangen"], ["Tüte", "Tüten"], ["Messerspitze", "Messerspitzen"], ["Kugel", "Kugeln"],
  ["Schote", "Schoten"], ["Zweig", "Zweige"], ["Staude", "Stauden"], ["Handvoll", "Handvoll"],
  ["pinch", "pinches"], ["clove", "cloves"], ["slice", "slices"], ["can", "cans"], ["tin", "tins"],
  ["cup", "cups"], ["bunch", "bunches"], ["sprig", "sprigs"], ["stalk", "stalks"], ["packet", "packets"],
  ["pack", "packs"], ["bottle", "bottles"], ["tablespoon", "tablespoons"], ["teaspoon", "teaspoons"],
];

/** The unit word in the form the scaled number wants, first letter's case kept; unknown words unchanged. */
function unitForCount(word: string, n: number): string {
  const w = word.toLocaleLowerCase();
  const pair = UNIT_PLURALS.find(([one, many]) => one.toLocaleLowerCase() === w || many.toLocaleLowerCase() === w);
  if (!pair) return word;
  const form = n > 1 ? pair[1] : pair[0];
  const upper = word[0] !== word[0].toLocaleLowerCase();
  return (upper ? form[0].toLocaleUpperCase() : form[0].toLocaleLowerCase()) + form.slice(1);
}

/**
 * Scale the leading number of a free-text amount („500 g" × 1.5 → „750 g").
 * From 1000 ml or g up the amount rolls over to l or kg („500 ml" × 2 → „1 l").
 * A count unit follows the new number („1 Prise" × 2 → „2 Prisen").
 * Amounts without a leading number („eine Prise") stay as they are.
 */
export function scaleAmount(amount: string, factor: number): string {
  if (factor === 1) return amount;
  const m = /^\s*(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+))?/.exec(amount);
  if (!m) return amount;
  let n = parseFloat(m[1].replace(",", "."));
  if (m[2]) n = n / Number(m[2]);
  if (!Number.isFinite(n)) return amount;
  let scaled = n * factor;
  let rest = amount.slice(m[0].length);
  const unit = /^(\s*)(\p{L}+)(?!\p{L})/u.exec(rest);
  const bigger = unit && UNIT_ROLLOVER[unit[2]];
  if (bigger && scaled >= 1000) {
    scaled /= 1000;
    rest = `${unit[1]}${bigger}${rest.slice(unit[0].length)}`;
    return `${formatAmount(Math.round(scaled * 100) / 100)}${rest}`;
  }
  const shown = Math.round(scaled * 10) / 10;
  if (unit) rest = `${unit[1]}${unitForCount(unit[2], shown)}${rest.slice(unit[0].length)}`;
  return `${formatAmount(shown)}${rest}`;
}

function formatAmount(n: number): string {
  return String(n).replace(".", ",");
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
  const m = /^\s*(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)\s*(.*)$/s.exec(amount ?? "");
  if (!m) return { number: "", unit: (amount ?? "").trim() };
  return { number: m[1].replace(/\s+/g, ""), unit: m[2].trim() };
}

/** Number and unit back into the one amount text („500 g"); both empty = no amount. */
export function joinAmount(number: string, unit: string): string {
  return [number.trim(), unit.trim()].filter(Boolean).join(" ");
}

export interface ShopGroup {
  /** The shop, or `""` for „Egal wo". */
  shop: string;
  ingredients: RecipeIngredient[];
}

/** Ingredients grouped by shop in the order of „Meine Läden"; unknown shops after, „Egal wo" last. */
export function ingredientsByShop(ingredients: readonly RecipeIngredient[], shops: readonly string[]): ShopGroup[] {
  const groups = new Map<string, RecipeIngredient[]>();
  for (const ing of ingredients) {
    const shop = ing.store?.trim() ?? "";
    const key = shops.find((s) => s.toLocaleLowerCase() === shop.toLocaleLowerCase()) ?? shop;
    const g = groups.get(key);
    if (g) g.push(ing);
    else groups.set(key, [ing]);
  }
  const rank = (shop: string) => {
    if (!shop) return Number.MAX_SAFE_INTEGER;
    const i = shops.indexOf(shop);
    return i < 0 ? shops.length : i;
  };
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([shop, list]) => ({ shop, ingredients: list }));
}

/** kcal for one serving, rounded to tens — `null` when no ingredient carries kcal. */
export function kcalPerServing(recipe: Recipe): number | null {
  const parts = (recipe.ingredients ?? []).map((i) => i.kcal).filter((k): k is number => typeof k === "number" && k > 0);
  if (parts.length === 0) return null;
  const total = parts.reduce((s, k) => s + k, 0);
  return Math.round(total / servingsOf(recipe) / 10) * 10;
}

/** How many recipes fit a filter — the count in the filter sheet and the editor. */
export function countFitting(recipes: readonly Recipe[], filter: CookingFilter | null, mine: readonly AllergenKey[]): number {
  return recipes.filter((r) => recipeFits(r, filter, mine)).length;
}

/** `YYYY-MM-DD` shifted by whole days (local calendar). */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/**
 * What planning these recipes does to the shopping list: how many distinct
 * ingredients go onto it and how many are skipped because they are „da" in
 * Vorräte (`stocked` holds normalised names). The message after „Eintragen"
 * and „Zutaten der Woche einkaufen".
 */
export function shoppingEffect(recipes: readonly Recipe[], stocked: ReadonlySet<string>): { onList: number; inStock: number } {
  const onList = new Set<string>();
  const inStock = new Set<string>();
  for (const r of recipes) {
    for (const ing of r.ingredients ?? []) {
      const key = ing.name.trim().toLowerCase();
      if (!key) continue;
      if (stocked.has(key)) inStock.add(key);
      else onList.add(key);
    }
  }
  return { onList: onList.size, inStock: inStock.size };
}
