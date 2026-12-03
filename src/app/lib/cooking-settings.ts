/**
 * Settings › Kochen (0.1.106): the person's own words for their recipes.
 *
 *  - `meals`     — Mahlzeiten with their times (factory four; rename, delete,
 *                  add, sort). „Alle" is no entry: it always stands, fixed.
 *  - `sorts`     — Sorten (factory seven; same editing).
 *  - `allergens` — which of the 14 EU allergens mark a recipe red.
 *  - `view`      — tiles or list, grouped by meal, favourites first.
 *  - `shops`     — Meine Läden, in the order recipe and shopping list follow.
 *  - `units`     — Meine Einheiten (5262): own units beside g, ml, TL … that
 *                  an ingredient's amount may carry.
 *  - `kcal`      — calorie counting, off by default.
 *  - `filters`   — the saved filters. „Alle Rezepte" is no entry either: it
 *                  always stands (`ALL_RECIPES_FILTER`).
 *
 * Factory entries keep their `factory` key and no `name` until the person
 * renames them, so they read in the app's language. One value that belongs to
 * the person: it travels between their own devices through one value pot
 * (`setting_cooking`), like the Alltag layout (`day-layout.ts`).
 *
 * 3642aa: the defaults, the normalising (what a stored or received value
 * means) and storing run in the core (card 14,
 * `core/src/cards/cooking/settings.rs`); the functions here are adapters. The
 * types, the change callback of `updateCookingSettings`, the event and the
 * sync registration stay here. Nothing here calls the core while modules load.
 */

import { localKey } from "@/app/lib/local-store";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import type { AllergenKey } from "@/app/lib/allergens";
import type { Recipe } from "@/app/types";
import { cookingAct, cookingAsk, type CookingWritten } from "@/app/lib/core/cooking-core";

export type FactoryMealKey = "breakfast" | "snack" | "lunch" | "dinner";
export type FactorySortKey = "meat" | "fish" | "vegetarian" | "vegan" | "quick" | "side" | "sweet";

export interface CookingMeal {
  id: string;
  /** Own name; missing = the factory name in the app's language. */
  name?: string;
  factory?: FactoryMealKey;
  /** „HH:MM" — when this meal usually is. */
  from?: string;
  to?: string;
}

export interface CookingSort {
  id: string;
  name?: string;
  factory?: FactorySortKey;
}

export type CookingOrigin = "any" | "own" | "net";

export interface CookingFilter {
  id: string;
  name?: string;
  factory?: "favorites";
  /** None = any meal; one of them must fit. */
  meals: string[];
  /** None = any sort; all of them must fit. */
  sorts: string[];
  favoritesOnly: boolean;
  withoutMyAllergens: boolean;
  origin: CookingOrigin;
}

export interface CookingView {
  mode: "tiles" | "list";
  groupByMeal: boolean;
  favoritesFirst: boolean;
}

export interface CookingSettings {
  meals: CookingMeal[];
  sorts: CookingSort[];
  allergens: AllergenKey[];
  view: CookingView;
  shops: string[];
  /** Meine Einheiten — own units, plain words, in the person's order (5262). */
  units: string[];
  kcal: boolean;
  filters: CookingFilter[];
  /** „Als Zeitblöcke in Alltag": every meal with times stands as a block „Essen" (`cooking-blocks.ts`). */
  mealBlocks: boolean;
  /** Rezeptquellen im Netz — the open collections „Im Netz suchen" asks. Only Wikibooks-Kochbuch for now. */
  sources: { wikibooks: boolean };
}

/** The filter that always stands and is never stored. */
export const ALL_RECIPES_FILTER_ID = "all";

export const COOKING_SETTINGS_KEY = localKey("aregoland_cooking_settings", { travels: "pot", pot: "setting_cooking" });
export const COOKING_SETTINGS_EVENT = "aregoland-cooking-settings-changed";

/** A new filter's shape — the core's (4460ci), the same it fills a stored filter from. */
export function emptyFilter(id: string): CookingFilter {
  return JSON.parse(cookingAsk<string>("settings", { q: "emptyFilter", id: JSON.stringify(id) })) as CookingFilter;
}

/**
 * The factory settings; `shops` are the shops the existing recipes already
 * name — so nobody's stores vanish from the choice.
 */
export function defaultCookingSettings(recipes: readonly Recipe[] = []): CookingSettings {
  return JSON.parse(cookingAsk<string>("settings", { q: "defaults", recipes: JSON.stringify(recipes) })) as CookingSettings;
}

/** A stored or received value made whole: unknown parts dropped, missing ones filled. */
export function normalizeCookingSettings(raw: unknown, recipes: readonly Recipe[] = []): CookingSettings {
  return JSON.parse(cookingAsk<string>("settings", { q: "normalize", raw: JSON.stringify(raw), recipes: JSON.stringify(recipes) })) as CookingSettings;
}

export function loadCookingSettings(): CookingSettings {
  return JSON.parse(cookingAsk<string>("settings", { q: "load" })) as CookingSettings;
}

/** Normalised by the core and stored; the event fires either way. */
function writeSettings(value: unknown): boolean {
  const done = cookingAct<CookingWritten>("settings", { op: "save", value: JSON.stringify(value) });
  if (typeof window !== "undefined") window.dispatchEvent(new Event(COOKING_SETTINGS_EVENT));
  return done.ok;
}

/**
 * Change the settings; the change is computed from the stored state, never a
 * stale copy. `false` = the store refused it (the caller says so).
 */
export function updateCookingSettings(change: (current: CookingSettings) => CookingSettings): boolean {
  return writeSettings(change(loadCookingSettings()));
}

let cookingSyncWired = false;
/** Registration at the shared data distributor (own devices, no server). */
export function initCookingSettingsSync(): void {
  if (cookingSyncWired) return;
  cookingSyncWired = true;
  registerSyncedValue({
    pot: defineValuePot("setting_cooking"),
    read: () => loadCookingSettings(),
    apply: (value) => writeSettings(value),
    changeEvents: [COOKING_SETTINGS_EVENT],
  });
}

/** A fresh id for an own meal, sort or filter. */
export function newCookingId(): string {
  return crypto.randomUUID();
}
