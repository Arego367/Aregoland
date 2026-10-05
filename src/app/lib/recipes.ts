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
 * `syncUpsert`/`syncRemove` am gemeinsamen Verteiler (sync-engine.ts) — erst
 * NACHDEM der Bestand abgelegt ist (1409e, wie `shopping-list.ts`): ein auf vollem
 * Speicher geschluckter Schreibvorgang reist nicht an die anderen Geräte, und der
 * Aufrufer bekommt `undefined`/`false` zurück. Die Absage selbst zeigt der
 * Speicher-Hinweis der Alltag-Ansicht (`DAY_STORAGE_KEYS`). Empfänger:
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

/**
 * Ablegen — `false` heisst, die Rezepte liegen NICHT so da (1409e). Der Aufrufer
 * liest das Ergebnis, BEVOR er spiegelt. `notify` feuert trotzdem: die Hörer lesen
 * nach und sehen damit den wahren Bestand.
 */
export function saveRecipes(recipes: Recipe[]): boolean {
  const written = writeLocal(RECIPES_KEY, JSON.stringify(recipes));
  notifyRecipesChanged();
  return written;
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

/** Anlegen — `undefined`, wenn das Rezept nicht abgelegt werden konnte. */
export function addRecipe(
  input: Omit<Recipe, "id" | "createdAt" | "updatedAt">,
): Recipe | undefined {
  const all = loadRecipes();
  const recipe: Recipe = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  all.push(recipe);
  if (!saveRecipes(all)) return undefined; // erst ablegen, dann spiegeln (1409e)
  syncUpsert(POT_RECIPE, recipe);
  return recipe;
}

/** Ändern — `undefined`, wenn es das Rezept nicht gibt oder nichts abgelegt wurde. */
export function updateRecipe(
  id: string,
  patch: Partial<Omit<Recipe, "id" | "createdAt">>,
): Recipe | undefined {
  const all = loadRecipes();
  const idx = all.findIndex((r) => r.id === id);
  if (idx < 0) return undefined;
  const next: Recipe = { ...all[idx], ...patch, updatedAt: nowIso() };
  all[idx] = next;
  if (!saveRecipes(all)) return undefined;
  syncUpsert(POT_RECIPE, next);
  return next;
}

/** Löschen — `false`, wenn es das Rezept nicht gibt oder die Löschung nicht abgelegt wurde. */
export function removeRecipe(id: string): boolean {
  const before = loadRecipes();
  const all = before.filter((r) => r.id !== id);
  if (all.length === before.length) return false;
  if (!saveRecipes(all)) return false;
  syncRemove(POT_RECIPE, id);
  return true;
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
