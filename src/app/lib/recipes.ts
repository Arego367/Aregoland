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
 * 3642aa: storing, reading and the rules run in the core (card 14,
 * `core/src/cards/cooking/records.rs`); the functions here are adapters. The
 * ids (`crypto.randomUUID()`), the change event, the distributor registration
 * and the mirroring stay here. Nothing here calls the core while modules load.
 *
 * Multi-Device-Sync: jede Mutation stempelt `updatedAt` und broadcastet via
 * `syncUpsert`/`syncRemove` am gemeinsamen Verteiler (sync-engine.ts) — erst
 * NACHDEM der Bestand abgelegt ist (1409e, wie `shopping-list.ts`): ein auf vollem
 * Speicher geschluckter Schreibvorgang reist nicht an die anderen Geräte, und der
 * Aufrufer bekommt `undefined`/`false` zurück. Die Absage selbst zeigt der
 * Speicher-Hinweis der Tagesansicht (`DAY_STORAGE_KEYS`). Empfänger:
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
import { localKey } from "@/app/lib/local-store";
import { cookingAct, cookingAsk, entriesOf, type CookingWritten } from "@/app/lib/core/cooking-core";

export const RECIPES_KEY = localKey("aregoland_recipes", { travels: "pot", pot: "recipe" });

/** Topf-Marke am Verteiler (zugleich Lösch-Notiz-Topf). */
export const POT_RECIPE = definePot<Recipe>("recipe");

/** UI-Reaktivitäts-Event — feuert bei jedem lokalen `saveRecipes()`-Call. */
export const RECIPES_CHANGED_EVENT = "aregoland-recipes-changed";

function notifyRecipesChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(RECIPES_CHANGED_EVENT));
  }
}

export function loadRecipes(): Recipe[] {
  return JSON.parse(cookingAsk<string>("recipes", { q: "list" })) as Recipe[];
}

/**
 * Ablegen — `false` heisst, die Rezepte liegen NICHT so da (1409e). Der Aufrufer
 * liest das Ergebnis, BEVOR er spiegelt. `notify` feuert trotzdem: die Hörer lesen
 * nach und sehen damit den wahren Bestand.
 */
export function saveRecipes(recipes: Recipe[]): boolean {
  const done = cookingAct<CookingWritten>("recipes", { op: "save", list: JSON.stringify(recipes) });
  notifyRecipesChanged();
  return done.ok;
}

/** Ein Rezept per ID nachschlagen (z.B. für den Essensplan-Anzeigenamen). */
export function getRecipe(id: string): Recipe | undefined {
  const found = cookingAsk<string | null>("recipes", { q: "get", id: JSON.stringify(id) });
  return found === null ? undefined : (JSON.parse(found) as Recipe);
}

/**
 * Findet ein Rezept per exaktem Namen (getrimmt, Groß/Klein egal). Für die
 * Freitext-Verknüpfung im Essensplan: tippt der Nutzer einen bestehenden
 * Rezept-Namen, wird das Rezept verknüpft. Leerer Name → kein Treffer.
 * (The rule is the core's; it gets only the names, not the photos.)
 */
export function findRecipeByName(
  recipes: Recipe[],
  name: string,
): Recipe | undefined {
  const names = Array.isArray(recipes) ? recipes.map((r) => (r === null || r === undefined ? null : { name: r.name })) : recipes;
  const at = cookingAsk<number>("recipes", { q: "byName", recipes: JSON.stringify(names), name: JSON.stringify(name) });
  return at < 0 ? undefined : recipes[at];
}

/** Anlegen — `undefined`, wenn das Rezept nicht abgelegt werden konnte. */
export function addRecipe(
  input: Omit<Recipe, "id" | "createdAt" | "updatedAt">,
): Recipe | undefined {
  const done = cookingAct<CookingWritten>("recipes", { op: "add", entries: entriesOf(input), id: crypto.randomUUID() });
  notifyRecipesChanged();
  if (!done.ok || !done.record) return undefined; // erst ablegen, dann spiegeln (1409e)
  const recipe = JSON.parse(done.record) as Recipe;
  syncUpsert(POT_RECIPE, recipe);
  return recipe;
}

/** Ändern — `undefined`, wenn es das Rezept nicht gibt oder nichts abgelegt wurde. */
export function updateRecipe(
  id: string,
  patch: Partial<Omit<Recipe, "id" | "createdAt">>,
): Recipe | undefined {
  const done = cookingAct<CookingWritten>("recipes", { op: "update", id: JSON.stringify(id), entries: entriesOf(patch) });
  if (!done.wrote) return undefined;
  notifyRecipesChanged();
  if (!done.ok || !done.record) return undefined;
  const next = JSON.parse(done.record) as Recipe;
  syncUpsert(POT_RECIPE, next);
  return next;
}

/** Löschen — `false`, wenn es das Rezept nicht gibt oder die Löschung nicht abgelegt wurde. */
export function removeRecipe(id: string): boolean {
  const before = getRecipe(id);
  const done = cookingAct<CookingWritten>("recipes", { op: "remove", id: JSON.stringify(id) });
  if (!done.wrote) return false;
  notifyRecipesChanged();
  if (!done.ok) return false;
  syncRemove(POT_RECIPE, id);
  // 5262j: its photos and videos on this device go with it (best effort — a leftover is only space).
  if (before) void dropRecipeMedia(before);
  return true;
}

/** The ids of a recipe's media in the device's store (`recipe-media.ts`). */
export function recipeMediaIds(r: Recipe): string[] {
  return [
    ...(r.photoVideo ? [r.photoVideo] : []),
    ...(r.media ?? []).map((m) => m.id),
    ...(r.stepDetails ?? []).flatMap((d) => (d.media ?? []).map((m) => m.id)),
  ];
}

async function dropRecipeMedia(r: Recipe): Promise<void> {
  const ids = recipeMediaIds(r);
  if (ids.length === 0) return;
  const { deleteRecipeMedia } = await import("@/app/lib/recipe-media");
  await deleteRecipeMedia(ids).catch(() => {});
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
