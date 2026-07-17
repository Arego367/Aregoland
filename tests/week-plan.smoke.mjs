// Wochenplan-Hilfe — reine Wochen-Logik + „behandelt"-Merker + Vorlage-Kopie (5.63).
//
// Sichert ab:
//   • weekStartIso: Montag-Anker (Mo/Mi/So derselben Woche → gleicher Montag).
//   • weekDayIsos / previousWeekDayIsos: 7 Tage Mo..So, Vorwoche.
//   • Merker (week-plan.ts): markWeekHandled/isWeekHandled, Kappen alter Wochen.
//   • isWeekPlanImpulseDue: behandelt → false, ganz vergangene Woche → false,
//     aktuelle/künftige unbehandelte Woche → true.
//   • copyPreviousWeekMeals: kopiert je Wochentag, überträgt Slot, Dubletten-Schutz.
//
// Anker: 2026-07-17 ist ein Freitag → Wochen-Montag = 2026-07-13.
//
// Läuft als:  npx tsx tests/week-plan.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const {
  weekStartIso,
  weekDayIsos,
  previousWeekDayIsos,
  loadHandledWeeks,
  isWeekHandled,
  markWeekHandled,
  isWeekPlanImpulseDue,
  copyPreviousWeekMeals,
} = await import("../src/app/lib/week-plan.ts");
const { addMeal, getMealsForDay, loadMealPlan } = await import("../src/app/lib/meal-plan.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── weekStartIso ─────────────────────────────────────────────────────────────
ok(weekStartIso("2026-07-13") === "2026-07-13", "Montag bleibt Montag");
ok(weekStartIso("2026-07-15") === "2026-07-13", "Mittwoch → Montag derselben Woche");
ok(weekStartIso("2026-07-17") === "2026-07-13", "Freitag → Montag derselben Woche");
ok(weekStartIso("2026-07-19") === "2026-07-13", "Sonntag → Montag derselben Woche (nicht nächste)");

// ── weekDayIsos / previousWeekDayIsos ────────────────────────────────────────
const week = weekDayIsos("2026-07-17");
ok(week.length === 7, "weekDayIsos liefert 7 Tage");
ok(week[0] === "2026-07-13" && week[6] === "2026-07-19", "Mo..So korrekt gespannt");
const prev = previousWeekDayIsos("2026-07-17");
ok(eq(prev, ["2026-07-06", "2026-07-07", "2026-07-08", "2026-07-09", "2026-07-10", "2026-07-11", "2026-07-12"]), "Vorwoche = 7 Tage davor");

// ── Merker ───────────────────────────────────────────────────────────────────
store.clear();
ok(!isWeekHandled("2026-07-17"), "frische Woche ist nicht behandelt");
markWeekHandled("2026-07-15"); // gleiche Woche wie 07-17
ok(isWeekHandled("2026-07-17"), "nach Merken: jeder Tag der Woche gilt als behandelt");
ok(!isWeekHandled("2026-07-24"), "andere Woche bleibt unbehandelt");

// Kappen: eine sehr alte Woche wird beim Merken einer aktuellen entfernt.
store.clear();
markWeekHandled("2020-01-08");    // Woche 2020-01-06
markWeekHandled("2026-07-15");    // Woche 2026-07-13 → alte fällt raus
const handled = loadHandledWeeks();
ok(handled.includes("2026-07-13"), "aktuelle Woche gemerkt");
ok(!handled.includes("2020-01-06"), "uralte Woche gekappt");

// ── isWeekPlanImpulseDue ─────────────────────────────────────────────────────
store.clear();
ok(isWeekPlanImpulseDue("2026-07-17", "2026-07-17"), "aktuelle unbehandelte Woche → Impuls fällig");
ok(isWeekPlanImpulseDue("2026-07-24", "2026-07-17"), "künftige unbehandelte Woche → Impuls fällig");
ok(!isWeekPlanImpulseDue("2026-07-08", "2026-07-17"), "ganz vergangene Woche → kein Impuls");
markWeekHandled("2026-07-17");
ok(!isWeekPlanImpulseDue("2026-07-17", "2026-07-17"), "behandelte Woche → kein Impuls");

// ── copyPreviousWeekMeals ────────────────────────────────────────────────────
store.clear();
// Vorwoche von 2026-07-15: Mittwoch = 2026-07-08 (prev[2]), Freitag = 2026-07-10 (prev[4]).
addMeal({ date: "2026-07-08", title: "Spaghetti", timeBlockId: "slot-lunch" });
addMeal({ date: "2026-07-10", title: "Pizza" });
const added = copyPreviousWeekMeals("2026-07-15");
ok(added === 2, "beide Vorwochen-Essen kopiert");
const wedMeals = getMealsForDay("2026-07-15"); // Mittwoch der Zielwoche
ok(wedMeals.length === 1 && wedMeals[0].title === "Spaghetti", "Mittwoch-Essen auf gleichen Wochentag gelegt");
ok(wedMeals[0].timeBlockId === "slot-lunch", "Mahlzeit-Slot mitkopiert");
ok(getMealsForDay("2026-07-17").some((m) => m.title === "Pizza"), "Freitag-Essen auf gleichen Wochentag gelegt");
// Erneutes Übernehmen doppelt nicht.
const again = copyPreviousWeekMeals("2026-07-15");
ok(again === 0, "zweiter Lauf legt nichts doppelt an");
ok(loadMealPlan().filter((m) => m.date === "2026-07-15").length === 1, "keine Dublette am Zieltag");

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
