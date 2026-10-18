/**
 * Settings › Kochen (0.1.106): the person's own words for their recipes.
 *
 *  - `meals`     — Mahlzeiten with their times (factory four; rename, delete,
 *                  add, sort). „Alle" is no entry: it always stands, fixed.
 *  - `sorts`     — Sorten (factory seven; same editing).
 *  - `allergens` — which of the 14 EU allergens mark a recipe red.
 *  - `view`      — tiles or list, grouped by meal, favourites first.
 *  - `shops`     — Meine Läden, in the order recipe and shopping list follow.
 *  - `kcal`      — calorie counting, off by default.
 *  - `filters`   — the saved filters. „Alle Rezepte" is no entry either: it
 *                  always stands (`ALL_RECIPES_FILTER`).
 *
 * Factory entries keep their `factory` key and no `name` until the person
 * renames them, so they read in the app's language. One value that belongs to
 * the person: it travels between their own devices through one value pot
 * (`setting_cooking`), like the Alltag layout (`day-layout.ts`).
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { isAllergenKey, type AllergenKey } from "@/app/lib/allergens";
import { loadRecipes } from "@/app/lib/recipes";
import type { Recipe } from "@/app/types";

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

const FACTORY_MEALS: readonly CookingMeal[] = [
  { id: "breakfast", factory: "breakfast", from: "07:00", to: "07:30" },
  { id: "snack", factory: "snack", from: "10:00", to: "10:30" },
  { id: "lunch", factory: "lunch", from: "12:30", to: "13:00" },
  { id: "dinner", factory: "dinner", from: "18:30", to: "19:00" },
];
const FACTORY_SORT_KEYS: readonly FactorySortKey[] = ["meat", "fish", "vegetarian", "vegan", "quick", "side", "sweet"];
const FACTORY_MEAL_KEYS: readonly FactoryMealKey[] = ["breakfast", "snack", "lunch", "dinner"];

export function emptyFilter(id: string): CookingFilter {
  return { id, meals: [], sorts: [], favoritesOnly: false, withoutMyAllergens: false, origin: "any" };
}

/** The shops the existing recipes already name — so nobody's stores vanish from the choice. */
function shopsOfRecipes(recipes: readonly Recipe[]): string[] {
  const out: string[] = [];
  for (const r of recipes) {
    for (const ing of r.ingredients ?? []) {
      const s = ing.store?.trim();
      if (s && !out.some((o) => o.toLocaleLowerCase() === s.toLocaleLowerCase())) out.push(s);
    }
  }
  return out;
}

export function defaultCookingSettings(recipes: readonly Recipe[] = []): CookingSettings {
  return {
    meals: FACTORY_MEALS.map((m) => ({ ...m })),
    sorts: FACTORY_SORT_KEYS.map((k) => ({ id: k, factory: k })),
    allergens: [],
    view: { mode: "tiles", groupByMeal: true, favoritesFirst: true },
    shops: shopsOfRecipes(recipes),
    kcal: false,
    filters: [{ ...emptyFilter("favorites"), factory: "favorites", favoritesOnly: true }],
    mealBlocks: false,
    sources: { wikibooks: true },
  };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function cleanName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim().slice(0, 60);
  return t || undefined;
}

function cleanIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) if (typeof x === "string" && x && !out.includes(x)) out.push(x);
  return out;
}

function cleanMeal(v: unknown): CookingMeal | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  if (typeof m.id !== "string" || !m.id || m.id === ALL_RECIPES_FILTER_ID) return null;
  const factory = (FACTORY_MEAL_KEYS as readonly unknown[]).includes(m.factory) ? (m.factory as FactoryMealKey) : undefined;
  const name = cleanName(m.name);
  if (!name && !factory) return null;
  const out: CookingMeal = { id: m.id };
  if (name) out.name = name;
  if (factory) out.factory = factory;
  if (typeof m.from === "string" && TIME.test(m.from)) out.from = m.from;
  if (typeof m.to === "string" && TIME.test(m.to)) out.to = m.to;
  return out;
}

function cleanSort(v: unknown): CookingSort | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  if (typeof m.id !== "string" || !m.id) return null;
  const factory = (FACTORY_SORT_KEYS as readonly unknown[]).includes(m.factory) ? (m.factory as FactorySortKey) : undefined;
  const name = cleanName(m.name);
  if (!name && !factory) return null;
  const out: CookingSort = { id: m.id };
  if (name) out.name = name;
  if (factory) out.factory = factory;
  return out;
}

function cleanFilter(v: unknown): CookingFilter | null {
  if (!v || typeof v !== "object") return null;
  const f = v as Record<string, unknown>;
  if (typeof f.id !== "string" || !f.id || f.id === ALL_RECIPES_FILTER_ID) return null;
  const factory = f.factory === "favorites" ? "favorites" : undefined;
  const name = cleanName(f.name);
  if (!name && !factory) return null;
  const out: CookingFilter = {
    ...emptyFilter(f.id),
    meals: cleanIds(f.meals),
    sorts: cleanIds(f.sorts),
    favoritesOnly: f.favoritesOnly === true,
    withoutMyAllergens: f.withoutMyAllergens === true,
    origin: f.origin === "own" || f.origin === "net" ? f.origin : "any",
  };
  if (name) out.name = name;
  if (factory) out.factory = factory;
  return out;
}

function uniqueById<T extends { id: string }>(list: (T | null)[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of list) {
    if (!x || seen.has(x.id)) continue;
    seen.add(x.id);
    out.push(x);
  }
  return out;
}

/** A stored or received value made whole: unknown parts dropped, missing ones filled. */
export function normalizeCookingSettings(raw: unknown, recipes: readonly Recipe[] = []): CookingSettings {
  const base = defaultCookingSettings(recipes);
  if (!raw || typeof raw !== "object") return base;
  const v = raw as Record<string, unknown>;
  const view = v.view && typeof v.view === "object" ? (v.view as Record<string, unknown>) : {};
  const shops: string[] = [];
  for (const s of Array.isArray(v.shops) ? v.shops : []) {
    const n = cleanName(s);
    if (n && !shops.some((o) => o.toLocaleLowerCase() === n.toLocaleLowerCase())) shops.push(n);
  }
  return {
    meals: Array.isArray(v.meals) ? uniqueById(v.meals.map(cleanMeal)) : base.meals,
    sorts: Array.isArray(v.sorts) ? uniqueById(v.sorts.map(cleanSort)) : base.sorts,
    allergens: Array.isArray(v.allergens) ? v.allergens.filter(isAllergenKey).filter((a, i, all) => all.indexOf(a) === i) : [],
    view: {
      mode: view.mode === "list" ? "list" : "tiles",
      groupByMeal: typeof view.groupByMeal === "boolean" ? view.groupByMeal : base.view.groupByMeal,
      favoritesFirst: typeof view.favoritesFirst === "boolean" ? view.favoritesFirst : base.view.favoritesFirst,
    },
    shops: Array.isArray(v.shops) ? shops : base.shops,
    kcal: v.kcal === true,
    filters: Array.isArray(v.filters) ? uniqueById(v.filters.map(cleanFilter)) : base.filters,
    mealBlocks: v.mealBlocks === true,
    sources: {
      wikibooks: v.sources && typeof v.sources === "object" && typeof (v.sources as Record<string, unknown>).wikibooks === "boolean"
        ? (v.sources as { wikibooks: boolean }).wikibooks
        : base.sources.wikibooks,
    },
  };
}

export function loadCookingSettings(): CookingSettings {
  try {
    const raw = readLocal(COOKING_SETTINGS_KEY);
    return normalizeCookingSettings(raw ? JSON.parse(raw) : null, raw ? [] : loadRecipes());
  } catch {
    return defaultCookingSettings(loadRecipes());
  }
}

function writeSettings(next: CookingSettings): boolean {
  const ok = writeLocal(COOKING_SETTINGS_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(COOKING_SETTINGS_EVENT));
  return ok;
}

/**
 * Change the settings; the change is computed from the stored state, never a
 * stale copy. `false` = the store refused it (the caller says so).
 */
export function updateCookingSettings(change: (current: CookingSettings) => CookingSettings): boolean {
  return writeSettings(normalizeCookingSettings(change(loadCookingSettings())));
}

let cookingSyncWired = false;
/** Registration at the shared data distributor (own devices, no server). */
export function initCookingSettingsSync(): void {
  if (cookingSyncWired) return;
  cookingSyncWired = true;
  registerSyncedValue({
    pot: defineValuePot("setting_cooking"),
    read: () => loadCookingSettings(),
    apply: (value) => writeSettings(normalizeCookingSettings(value)),
    changeEvents: [COOKING_SETTINGS_EVENT],
  });
}

/** A fresh id for an own meal, sort or filter. */
export function newCookingId(): string {
  return crypto.randomUUID();
}
