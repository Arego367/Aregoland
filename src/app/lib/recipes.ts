/**
 * Kochbuch — localStorage-Storage für eigene Rezepte (5.61).
 *
 * Storage-Modell:
 * - `aregoland_recipes` — flache Liste aller Rezepte (`Recipe[]`). Jedes Rezept
 *   trägt seine Zutaten (`RecipeIngredient[]`) direkt bei sich; nichts wird
 *   zusammengerechnet (kein Mengen-System).
 *
 * Kein Kochbuch-Vorlauf: das Kochbuch ist optional. Der Essensplan
 * (`meal-plan.ts`) kommt auch mit reinem Freitext aus — ein Rezept ist nur die
 * Basis für die spätere Einkaufslisten-Projektion.
 *
 * Multi-Device-Sync: jede Mutation stempelt `updatedAt` und broadcastet via
 * `syncUpsert`/`syncRemove` am gemeinsamen Verteiler (sync-engine.ts). Empfänger:
 * Last-Write-Wins; die Registrierung (`initRecipesSync`) läuft über
 * `registerJsonArrayPot` — der Verteiler hält Lösch-Notizen und Resurrection-
 * Schutz zentral. Rein P2P, kein Server.
 */

import type { Recipe } from "@/app/types";
import {
  definePot,
  registerJsonArrayPot,
  syncUpsert,
  syncRemove,
} from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export const RECIPES_KEY = localKey("aregoland_recipes", { travels: "pot", pot: "recipe" });

/** Topf-Marke am Verteiler (zugleich Lösch-Notiz-Topf). */
export const POT_RECIPE = definePot<Recipe>("recipe");

/** UI-Reaktivitäts-Event — feuert bei jedem lokalen `saveRecipes()`-Call. */
export const RECIPES_CHANGED_EVENT = "aregoland-recipes-changed";

function nowIso(): string {
  return new Date().toISOString();
}

function notifyRecipesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(RECIPES_CHANGED_EVENT));
  }
}

export function loadRecipes(): Recipe[] {
  try {
    const raw = readLocal(RECIPES_KEY);
    const recipes: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(recipes) ? (recipes as Recipe[]) : [];
  } catch {
    return [];
  }
}

export function saveRecipes(recipes: Recipe[]): void {
  writeLocal(RECIPES_KEY, JSON.stringify(recipes));
  notifyRecipesChanged();
}

/** Ein Rezept per ID nachschlagen (z.B. für den Essensplan-Anzeigenamen). */
export function getRecipe(id: string): Recipe | undefined {
  return loadRecipes().find((r) => r.id === id);
}

/**
 * Findet ein Rezept per exaktem Namen (getrimmt, Groß/Klein egal). Für die
 * Freitext-Verknüpfung im Essensplan: tippt der Nutzer einen bestehenden
 * Rezept-Namen, wird das Rezept verknüpft. Leerer Name → kein Treffer.
 */
export function findRecipeByName(
  recipes: Recipe[],
  name: string,
): Recipe | undefined {
  const needle = name.trim().toLowerCase();
  if (!needle) return undefined;
  return recipes.find((r) => r.name.trim().toLowerCase() === needle);
}

export function addRecipe(
  input: Omit<Recipe, "id" | "createdAt" | "updatedAt">,
): Recipe {
  const all = loadRecipes();
  const recipe: Recipe = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  all.push(recipe);
  saveRecipes(all);
  syncUpsert(POT_RECIPE, recipe);
  return recipe;
}

export function updateRecipe(
  id: string,
  patch: Partial<Omit<Recipe, "id" | "createdAt">>,
): Recipe | undefined {
  const all = loadRecipes();
  const idx = all.findIndex((r) => r.id === id);
  if (idx < 0) return undefined;
  const next: Recipe = { ...all[idx], ...patch, updatedAt: nowIso() };
  all[idx] = next;
  saveRecipes(all);
  syncUpsert(POT_RECIPE, next);
  return next;
}

export function removeRecipe(id: string): void {
  const before = loadRecipes();
  const all = before.filter((r) => r.id !== id);
  if (all.length === before.length) return;
  saveRecipes(all);
  syncRemove(POT_RECIPE, id);
}

/** Frische Zutat-Zeile mit stabiler ID (für den Editor). */
export function newIngredientId(): string {
  return crypto.randomUUID();
}

// ── Registrierung am Verteiler ───────────────────────────────────────────────

let recipesSyncWired = false;

export function initRecipesSync(): void {
  if (recipesSyncWired) return;
  recipesSyncWired = true;
  registerJsonArrayPot<Recipe>({
    pot: POT_RECIPE,
    storageKey: RECIPES_KEY,
    changeEvents: [RECIPES_CHANGED_EVENT],
  });
}
