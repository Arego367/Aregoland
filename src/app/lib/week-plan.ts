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
 */

import { parseDate, toDateStr, weekdayMon } from "@/app/lib/calendar-grid";
import { loadMealPlan, addMeal } from "@/app/lib/meal-plan";
import { writeLocal, localKey } from "@/app/lib/local-store";

/** Merker der bereits behandelten Wochen (Liste von Montags-ISO-Daten). */
export const WEEK_PLAN_HANDLED_KEY = localKey("aregoland_week_plan_handled", {
  stays: "marker",
  why: "Merker „diese Woche schon behandelt“, bewusst ohne Abgleich.",
});

/** Feuert, wenn der „behandelt"-Merker sich ändert (Banner zieht live nach). */
export const WEEK_PLAN_CHANGED_EVENT = "aregoland-week-plan-changed";

/** Wie viele Wochen der Merker rückwärts behält, bevor er alte Einträge kappt. */
const HANDLED_KEEP_WEEKS = 8;

// ── Wochen-Datums-Helfer (Montag-basiert, lokale Kalender-Felder) ────────────

/** Montag (ISO YYYY-MM-DD) der Woche, die `dayIso` enthält. */
export function weekStartIso(dayIso: string): string {
  const d = parseDate(dayIso);
  d.setDate(d.getDate() - weekdayMon(d));
  return toDateStr(d);
}

/** Die sieben ISO-Tage (Mo..So) einer Woche, ab dem gegebenen Montag. */
function sevenFrom(startIso: string): string[] {
  const start = parseDate(startIso);
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    out.push(toDateStr(d));
  }
  return out;
}

/** Die sieben ISO-Tage (Mo..So) der Woche, die `dayIso` enthält. */
export function weekDayIsos(dayIso: string): string[] {
  return sevenFrom(weekStartIso(dayIso));
}

/** Die sieben ISO-Tage (Mo..So) der Woche VOR der, die `dayIso` enthält. */
export function previousWeekDayIsos(dayIso: string): string[] {
  const start = parseDate(weekStartIso(dayIso));
  start.setDate(start.getDate() - 7);
  return sevenFrom(toDateStr(start));
}

// ── „behandelt"-Merker (pro Gerät, kein Sync) ────────────────────────────────

/** Liste der behandelten Wochen (Montags-ISO). Defensiv gegen kaputten Stand. */
export function loadHandledWeeks(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(WEEK_PLAN_HANDLED_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? (arr as string[]).filter((w) => typeof w === "string") : [];
  } catch {
    return [];
  }
}

/** Ist die Woche von `dayIso` schon behandelt (geplant oder weggetippt)? */
export function isWeekHandled(dayIso: string): boolean {
  return loadHandledWeeks().includes(weekStartIso(dayIso));
}

/**
 * Merkt die Woche von `dayIso` als behandelt und kappt alte Einträge (der
 * Merker bleibt klein). Feuert {@link WEEK_PLAN_CHANGED_EVENT}, damit das offene
 * Banner sofort verschwindet.
 */
export function markWeekHandled(dayIso: string): void {
  if (typeof localStorage === "undefined") return;
  const start = weekStartIso(dayIso);
  const set = new Set(loadHandledWeeks());
  set.add(start);
  // Nur jüngere Wochen behalten (ab HANDLED_KEEP_WEEKS vor dieser Woche).
  const cutoffDate = parseDate(start);
  cutoffDate.setDate(cutoffDate.getDate() - HANDLED_KEEP_WEEKS * 7);
  const cutoff = toDateStr(cutoffDate);
  const pruned = Array.from(set)
    .filter((w) => w >= cutoff)
    .sort();
  writeLocal(WEEK_PLAN_HANDLED_KEY, JSON.stringify(pruned));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(WEEK_PLAN_CHANGED_EVENT));
  }
}

/**
 * Soll der Wochen-Impuls in der Kachel erscheinen? Wenn die Woche von `dayIso`
 * noch nicht behandelt ist UND nicht komplett in der Vergangenheit liegt (eine
 * ganz vergangene Woche nudgt nicht mehr). `todayIso` = echtes Heute.
 */
export function isWeekPlanImpulseDue(dayIso: string, todayIso: string): boolean {
  if (isWeekHandled(dayIso)) return false;
  const weekEnd = weekDayIsos(dayIso)[6];
  return weekEnd >= todayIso;
}

// ── „Letzte Woche als Vorlage" ───────────────────────────────────────────────

/**
 * Kopiert die Essen der Vorwoche auf die Woche von `dayIso` (gleicher Wochentag).
 * Ein Ziel-Tag, der bereits ein Essen mit gleichem Namen (getrimmt, Groß/Klein-
 * egal) im gleichen Mahlzeit-Slot trägt, wird übersprungen — mehrfaches
 * Übernehmen doppelt also nicht. Liefert die Anzahl neu angelegter Essen.
 */
export function copyPreviousWeekMeals(dayIso: string): number {
  const prev = previousWeekDayIsos(dayIso);
  const cur = weekDayIsos(dayIso);
  // Einmal laden; neu Angelegtes lokal mitführen, damit der Dubletten-Check
  // auch innerhalb eines Laufs greift.
  const known = loadMealPlan();
  const sameMeal = (
    a: { title: string; timeBlockId?: string },
    b: { title: string; timeBlockId?: string },
  ): boolean =>
    a.title.trim().toLowerCase() === b.title.trim().toLowerCase() &&
    (a.timeBlockId ?? "") === (b.timeBlockId ?? "");

  let added = 0;
  for (let i = 0; i < 7; i++) {
    const source = known.filter((m) => m.date === prev[i]);
    for (const m of source) {
      const target = { title: m.title, timeBlockId: m.timeBlockId };
      const exists = known.some((x) => x.date === cur[i] && sameMeal(x, target));
      if (exists) continue;
      const created = addMeal({
        date: cur[i],
        title: m.title,
        recipeId: m.recipeId,
        timeBlockId: m.timeBlockId,
      });
      known.push(created);
      added++;
    }
  }
  return added;
}
