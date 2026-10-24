/**
 * Essensplan — localStorage-Storage für Essen an einem Tag („Mittwoch Spaghetti", 5.61).
 *
 * Storage-Modell:
 * - `aregoland_meal_plan` — flache Liste aller Essens-Einträge (`MealPlanEntry[]`).
 *   Jeder Eintrag liegt über `date` (YYYY-MM-DD) auf genau einem Tag. `title` ist
 *   immer gesetzt (Anzeige-Name); `recipeId` verweist optional ins Kochbuch
 *   (`recipes.ts`) — Basis für die spätere Einkaufslisten-Projektion.
 *
 * Kein Kochbuch-Vorlauf: ein Essen kann reiner Freitext sein (kein `recipeId`).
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
 * Speicher-Hinweis der Alltag-Ansicht (`DAY_STORAGE_KEYS`). Empfänger:
 * Last-Write-Wins; die Registrierung (`initMealPlanSync`) läuft über
 * `registerJsonArrayPot`. Rein P2P, kein Server.
 */

import type { MealPlanEntry, Recipe } from "@/app/types";
import {
  definePot,
  registerJsonArrayPot,
  syncUpsert,
  syncRemove,
} from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { cookingAct, cookingAsk, entriesOf, type CookingWritten } from "@/app/lib/core/cooking-core";

export const MEAL_PLAN_KEY = localKey("aregoland_meal_plan", { travels: "pot", pot: "meal_plan" });

/** Topf-Marke am Verteiler (zugleich Lösch-Notiz-Topf). */
export const POT_MEAL_PLAN = definePot<MealPlanEntry>("meal_plan");

/** UI-Reaktivitäts-Event — feuert bei jedem lokalen `saveMealPlan()`-Call. */
export const MEAL_PLAN_CHANGED_EVENT = "aregoland-meal-plan-changed";

function notifyMealPlanChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(MEAL_PLAN_CHANGED_EVENT));
  }
}

export function loadMealPlan(): MealPlanEntry[] {
  return JSON.parse(cookingAsk<string>("mealPlan", { q: "list" })) as MealPlanEntry[];
}

/**
 * Ablegen — `false` heisst, der Plan liegt NICHT so da (1409e). Der Aufrufer liest
 * das Ergebnis, BEVOR er spiegelt. `notify` feuert trotzdem: die Hörer lesen nach
 * und sehen damit den wahren Bestand.
 */
export function saveMealPlan(entries: MealPlanEntry[]): boolean {
  const done = cookingAct<CookingWritten>("mealPlan", { op: "save", list: JSON.stringify(entries) });
  notifyMealPlanChanged();
  return done.ok;
}

/** Alle Essen eines Tages (ISO YYYY-MM-DD) in Anlege-Reihenfolge. */
export function getMealsForDay(day: string): MealPlanEntry[] {
  return JSON.parse(cookingAsk<string>("mealPlan", { q: "day", day: JSON.stringify(day) })) as MealPlanEntry[];
}

/**
 * Anzeige-Name eines Essens: der LEBENDE Rezept-Name, solange `recipeId`
 * auflösbar ist (folgt Umbenennungen im Kochbuch), sonst der `title`-
 * Schnappschuss — überlebt ein gelöschtes Rezept. (The rule is the core's; it
 * gets only the ids.)
 */
export function mealDisplayName(meal: MealPlanEntry, recipes: Recipe[]): string {
  const ids = Array.isArray(recipes) ? recipes.map((x) => (x === null || x === undefined ? null : { id: x.id })) : recipes;
  const at = cookingAsk<number>("mealPlan", {
    q: "displayIndex",
    meal: JSON.stringify(meal === null || meal === undefined ? meal : { recipeId: meal.recipeId }),
    recipes: JSON.stringify(ids),
  });
  return at < 0 ? meal.title : recipes[at].name;
}

/** Anlegen — `undefined`, wenn das Essen nicht abgelegt werden konnte. */
export function addMeal(
  input: Omit<MealPlanEntry, "id" | "createdAt" | "updatedAt">,
): MealPlanEntry | undefined {
  const done = cookingAct<CookingWritten>("mealPlan", { op: "add", entries: entriesOf(input), id: crypto.randomUUID() });
  notifyMealPlanChanged();
  if (!done.ok || !done.record) return undefined; // erst ablegen, dann spiegeln (1409e)
  const meal = JSON.parse(done.record) as MealPlanEntry;
  syncUpsert(POT_MEAL_PLAN, meal);
  return meal;
}

/** Ändern — `undefined`, wenn es das Essen nicht gibt oder nichts abgelegt wurde. */
export function updateMeal(
  id: string,
  patch: Partial<Omit<MealPlanEntry, "id" | "createdAt">>,
): MealPlanEntry | undefined {
  const done = cookingAct<CookingWritten>("mealPlan", { op: "update", id: JSON.stringify(id), entries: entriesOf(patch) });
  if (!done.wrote) return undefined;
  notifyMealPlanChanged();
  if (!done.ok || !done.record) return undefined;
  const next = JSON.parse(done.record) as MealPlanEntry;
  syncUpsert(POT_MEAL_PLAN, next);
  return next;
}

/** Löschen — `false`, wenn es das Essen nicht gibt oder die Löschung nicht abgelegt wurde. */
export function removeMeal(id: string): boolean {
  const done = cookingAct<CookingWritten>("mealPlan", { op: "remove", id: JSON.stringify(id) });
  if (!done.wrote) return false;
  notifyMealPlanChanged();
  if (!done.ok) return false;
  syncRemove(POT_MEAL_PLAN, id);
  return true;
}

// ── Registrierung am Verteiler ───────────────────────────────────────────────

let mealPlanSyncWired = false;

export function initMealPlanSync(): void {
  if (mealPlanSyncWired) return;
  mealPlanSyncWired = true;
  registerJsonArrayPot<MealPlanEntry>({
    pot: POT_MEAL_PLAN,
    storageKey: MEAL_PLAN_KEY,
    changeEvents: [MEAL_PLAN_CHANGED_EVENT],
  });
}
