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
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export const MEAL_PLAN_KEY = localKey("aregoland_meal_plan", { travels: "pot", pot: "meal_plan" });

/** Topf-Marke am Verteiler (zugleich Lösch-Notiz-Topf). */
export const POT_MEAL_PLAN = definePot<MealPlanEntry>("meal_plan");

/** UI-Reaktivitäts-Event — feuert bei jedem lokalen `saveMealPlan()`-Call. */
export const MEAL_PLAN_CHANGED_EVENT = "aregoland-meal-plan-changed";

function nowIso(): string {
  return new Date().toISOString();
}

function notifyMealPlanChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(MEAL_PLAN_CHANGED_EVENT));
  }
}

export function loadMealPlan(): MealPlanEntry[] {
  try {
    const raw = readLocal(MEAL_PLAN_KEY);
    const entries: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(entries) ? (entries as MealPlanEntry[]) : [];
  } catch {
    return [];
  }
}

/**
 * Ablegen — `false` heisst, der Plan liegt NICHT so da (1409e). Der Aufrufer liest
 * das Ergebnis, BEVOR er spiegelt. `notify` feuert trotzdem: die Hörer lesen nach
 * und sehen damit den wahren Bestand.
 */
export function saveMealPlan(entries: MealPlanEntry[]): boolean {
  const written = writeLocal(MEAL_PLAN_KEY, JSON.stringify(entries));
  notifyMealPlanChanged();
  return written;
}

/** Alle Essen eines Tages (ISO YYYY-MM-DD) in Anlege-Reihenfolge. */
export function getMealsForDay(day: string): MealPlanEntry[] {
  return loadMealPlan().filter((m) => m.date === day);
}

/**
 * Anzeige-Name eines Essens: der LEBENDE Rezept-Name, solange `recipeId`
 * auflösbar ist (folgt Umbenennungen im Kochbuch), sonst der `title`-
 * Schnappschuss — überlebt ein gelöschtes Rezept.
 */
export function mealDisplayName(meal: MealPlanEntry, recipes: Recipe[]): string {
  if (meal.recipeId) {
    const r = recipes.find((x) => x.id === meal.recipeId);
    if (r) return r.name;
  }
  return meal.title;
}

/** Anlegen — `undefined`, wenn das Essen nicht abgelegt werden konnte. */
export function addMeal(
  input: Omit<MealPlanEntry, "id" | "createdAt" | "updatedAt">,
): MealPlanEntry | undefined {
  const all = loadMealPlan();
  const meal: MealPlanEntry = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  all.push(meal);
  if (!saveMealPlan(all)) return undefined; // erst ablegen, dann spiegeln (1409e)
  syncUpsert(POT_MEAL_PLAN, meal);
  return meal;
}

/** Ändern — `undefined`, wenn es das Essen nicht gibt oder nichts abgelegt wurde. */
export function updateMeal(
  id: string,
  patch: Partial<Omit<MealPlanEntry, "id" | "createdAt">>,
): MealPlanEntry | undefined {
  const all = loadMealPlan();
  const idx = all.findIndex((m) => m.id === id);
  if (idx < 0) return undefined;
  const next: MealPlanEntry = { ...all[idx], ...patch, updatedAt: nowIso() };
  all[idx] = next;
  if (!saveMealPlan(all)) return undefined;
  syncUpsert(POT_MEAL_PLAN, next);
  return next;
}

/** Löschen — `false`, wenn es das Essen nicht gibt oder die Löschung nicht abgelegt wurde. */
export function removeMeal(id: string): boolean {
  const before = loadMealPlan();
  const all = before.filter((m) => m.id !== id);
  if (all.length === before.length) return false;
  if (!saveMealPlan(all)) return false;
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
