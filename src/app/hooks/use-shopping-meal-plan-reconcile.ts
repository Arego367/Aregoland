/**
 * Einkaufsliste aus dem Essensplan app-weit nachführen (5.62, step-f #3).
 *
 * `reconcileFromMealPlan` lief nur, solange der Einkaufslisten-Manager offen war:
 * ein geplantes Essen erreichte die Liste (und über sie den Haushalt) erst, wenn
 * jemand den Manager öffnete, und Zeilen für vergangene Tage blieben stehen. Der
 * Haken hier hängt am Hintergrund-Stück und rechnet neu
 *
 *   - beim Start — erst wenn alle Töpfe am Verteiler angemeldet sind
 *     (`whenListening`), sonst reiste die Änderung nicht an die eigenen Geräte,
 *   - bei jeder Plan-/Rezept-Änderung (lokal und per Abgleich), gebündelt,
 *   - beim Tageswechsel (Mitternachts-Wecker + beim Zurückkommen in die App), damit
 *     die Zutaten vergangener Essen von der Liste gehen.
 *
 * Die Neuberechnung ist idempotent (schreibt/sendet nur echte Änderungen) und hört
 * bewusst NICHT auf `aregoland-shopping-changed` — die feuert sie selbst, auch wenn
 * der Speicher voll ist, und das wäre eine Schleife.
 */

import { useEffect } from "react";
import { reconcileFromMealPlan, todayIso } from "@/app/lib/shopping-list";
import { MEAL_PLAN_CHANGED_EVENT } from "@/app/lib/meal-plan";
import { RECIPES_CHANGED_EVENT } from "@/app/lib/recipes";
import { DAY_LAYOUT_EVENT } from "@/app/lib/day-layout";
import { whenListening } from "@/app/lib/listen-latch";
import { whenCards } from "@/app/lib/core/app-core";

/** Bündel-Fenster: „Letzte Woche übernehmen" legt mehrere Essen hintereinander an. */
const BURST_MS = 300;

/** Millisekunden bis kurz nach der nächsten lokalen Mitternacht. */
function msUntilNextDay(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
  return Math.max(1000, next.getTime() - now.getTime());
}

export function useShoppingMealPlanReconcile(deviceId: string | undefined): void {
  useEffect(() => {
    if (!deviceId || typeof window === "undefined") return;
    let alive = true;
    let lastDay = "";
    let burst: number | null = null;
    let midnight: number | null = null;

    const run = () => {
      if (!alive) return;
      lastDay = todayIso();
      try {
        reconcileFromMealPlan();
      } catch {
        /* eine kaputte Neuberechnung darf den Hintergrund nicht mitreißen */
      }
    };
    // 3642aa: the plan and the cookbook are read from card 14 in the core's
    // cards module (card 0.134.5).
    const runWhenReady = () => whenListening(() => void whenCards().then(run));

    const schedule = () => {
      if (burst !== null) window.clearTimeout(burst);
      burst = window.setTimeout(() => {
        burst = null;
        runWhenReady();
      }, BURST_MS);
    };

    const armMidnight = () => {
      if (midnight !== null) window.clearTimeout(midnight);
      midnight = window.setTimeout(() => {
        midnight = null;
        runWhenReady();
        armMidnight();
      }, msUntilNextDay());
    };

    // Im Hintergrund schlafen Wecker; beim Zurückkommen nachholen, wenn der Tag
    // gewechselt hat (und den Wecker neu stellen — er kann verschoben sein).
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (lastDay && lastDay !== todayIso()) runWhenReady();
      armMidnight();
    };

    runWhenReady();
    armMidnight();
    window.addEventListener(MEAL_PLAN_CHANGED_EVENT, schedule);
    window.addEventListener(RECIPES_CHANGED_EVENT, schedule);
    // Switching „Zutaten auf die Einkaufsliste" on or off (Einstellungen › Alltag › Kochen).
    window.addEventListener(DAY_LAYOUT_EVENT, schedule);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      if (burst !== null) window.clearTimeout(burst);
      if (midnight !== null) window.clearTimeout(midnight);
      window.removeEventListener(MEAL_PLAN_CHANGED_EVENT, schedule);
      window.removeEventListener(RECIPES_CHANGED_EVENT, schedule);
      window.removeEventListener(DAY_LAYOUT_EVENT, schedule);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [deviceId]);
}
