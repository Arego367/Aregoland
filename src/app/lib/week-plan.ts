/**
 * Wochenplan-Hilfe (5.63) — reine Wochen-Logik + der „schon geplant?"-Merker.
 *
 * Die Wochenplan-Hilfe ist ein kurzer geführter Moment einmal die Woche (kein
 * eigener Bereich, kein Planungs-Werkzeug): ein Impuls in der Alltag-Kachel legt
 * Essen und Aufgaben locker auf die sieben Tage. Diese Datei hält nur die
 * Rechen-Helfer und den lokalen Merker; die Oberfläche lebt in
 * `WeekPlanDialog.tsx`, die Daten in `meal-plan.ts` (Essen) und `tasks.ts`
 * (Aufgaben).
 *
 * Der Merker („diese Woche schon behandelt") liegt pro Gerät in localStorage,
 * getrennt von der Identität — er ist reine Anzeige-Präferenz und synct NICHT
 * zwischen Geräten (wie `day-preferences.ts`). Kein Server (eiserne Regel).
 *
 * Since 4460v the rules — the week's Monday and days, which weeks the marker
 * keeps, when the impulse is due, which of last week's meals are copied —
 * are card 5's in the core (part `weekPlan`, `core/src/cards/day/week_plan.rs`).
 * This file keeps the marker's store key, the change event, today's date, the
 * meal plan's read and `addMeal`.
 */

import { toDateStr } from "@/app/lib/calendar-grid";
import { loadMealPlan, addMeal } from "@/app/lib/meal-plan";
import { readLocalList, writeLocal, localKey } from "@/app/lib/local-store";
import { askDay } from "@/app/lib/day-core";
import type { MealPlanEntry } from "@/app/types";

/** Merker der bereits behandelten Wochen (Liste von Montags-ISO-Daten). */
export const WEEK_PLAN_HANDLED_KEY = localKey("aregoland_week_plan_handled", {
  stays: "marker",
  why: "Merker „diese Woche schon behandelt“, bewusst ohne Abgleich.",
});

/**
 * How many steps the week-plan dialog has (framework · tasks). The dialog's
 * step dots and its intro text („In zwei Schritten …") both follow it; the
 * smoke `tests/week-plan.smoke.mjs` and the scenario `calendar.week-plan`
 * hold the intro to this number (5808).
 */
export const WEEK_PLAN_STEP_COUNT = 2;

/** Feuert, wenn der „behandelt"-Merker sich ändert (Banner zieht live nach). */
export const WEEK_PLAN_CHANGED_EVENT = "aregoland-week-plan-changed";

/** Lokales Heute als ISO `YYYY-MM-DD`. */
function localTodayIso(): string {
  return toDateStr(new Date());
}

/** What the store's marker list holds (read through the catch-up board). */
function storedList(): unknown[] {
  return readLocalList<unknown>(WEEK_PLAN_HANDLED_KEY);
}

// ── Wochen-Datums-Helfer (Montag-basiert, lokale Kalender-Felder) ────────────

/** Montag (ISO YYYY-MM-DD) der Woche, die `dayIso` enthält. */
export function weekStartIso(dayIso: string): string {
  return askDay<string>("weekPlan", "weekStart", { day: dayIso });
}

/** Die sieben ISO-Tage (Mo..So) der Woche, die `dayIso` enthält. */
export function weekDayIsos(dayIso: string): string[] {
  return askDay<string[]>("weekPlan", "weekDays", { day: dayIso });
}

/** Die sieben ISO-Tage (Mo..So) der Woche VOR der, die `dayIso` enthält. */
export function previousWeekDayIsos(dayIso: string): string[] {
  return askDay<string[]>("weekPlan", "previousWeekDays", { day: dayIso });
}

// ── „behandelt"-Merker (pro Gerät, kein Sync) ────────────────────────────────

/**
 * Liste der behandelten Wochen (Montags-ISO). Defensiv gegen kaputten Stand.
 *
 * Über `readLocalList` (Nachhol-Brett), nicht direkt am `localStorage`: geschrieben
 * wird über `writeLocal` — lehnt der volle Speicher den Merker ab, liegt er diese
 * Sitzung über auf dem Brett, und ein roher Lesezugriff sähe ihn nicht (das Banner
 * käme sofort zurück).
 */
export function loadHandledWeeks(): string[] {
  return askDay<string[]>("weekPlan", "handled", { list: storedList() });
}

/** Ist die Woche von `dayIso` schon behandelt (geplant oder weggetippt)? */
export function isWeekHandled(dayIso: string): boolean {
  return askDay<boolean>("weekPlan", "isHandled", { list: storedList(), day: dayIso });
}

/**
 * Merkt die Woche von `dayIso` als behandelt und kappt alte Einträge (der
 * Merker bleibt klein; gekappt relativ zur AKTUELLEN Woche `todayIso` — the
 * core's rule). Feuert {@link WEEK_PLAN_CHANGED_EVENT}, damit das offene
 * Banner sofort verschwindet.
 */
export function markWeekHandled(dayIso: string, todayIso: string = localTodayIso()): void {
  const kept = askDay<string[]>("weekPlan", "mark", { list: storedList(), day: dayIso, today: todayIso });
  writeLocal(WEEK_PLAN_HANDLED_KEY, JSON.stringify(kept));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(WEEK_PLAN_CHANGED_EVENT));
  }
}

/**
 * Soll der Wochen-Impuls in der Kachel erscheinen? Nur für die AKTUELLE und die
 * NÄCHSTE Woche (relativ zum echten Heute `todayIso`), und nur, solange sie noch
 * nicht behandelt ist (step-d #23).
 */
export function isWeekPlanImpulseDue(dayIso: string, todayIso: string): boolean {
  return askDay<boolean>("weekPlan", "impulseDue", { list: storedList(), day: dayIso, today: todayIso });
}

// ── „Letzte Woche als Vorlage" ───────────────────────────────────────────────

type CopyStep = { add: Omit<MealPlanEntry, "id" | "createdAt" | "updatedAt">; at: [number, number, number] } | null;

/**
 * Kopiert die Essen der Vorwoche auf die Woche von `dayIso` (gleicher Wochentag),
 * ohne Dubletten (the core decides, one meal per question). Liefert die Anzahl
 * neu angelegter Essen.
 */
export function copyPreviousWeekMeals(dayIso: string): number {
  // Einmal laden; neu Angelegtes lokal mitführen, damit der Dubletten-Check
  // auch innerhalb eines Laufs greift.
  const known: unknown[] = loadMealPlan();
  let at: [number, number, number] | undefined;
  let added = 0;
  for (;;) {
    const next: CopyStep = askDay<CopyStep>("weekPlan", "copyStep", { meals: known, day: dayIso, at });
    if (!next) return added;
    at = next.at;
    const created = addMeal(next.add);
    // Nicht abgelegt (Speicher voll) → nicht mitzählen; der Speicher-Hinweis
    // sagt warum, die Rückmeldung nennt nur, was wirklich da ist.
    if (!created) continue;
    known.push(created);
    added++;
  }
}
