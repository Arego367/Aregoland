// Wochenplan-Hilfe — reine Wochen-Logik + „behandelt"-Merker + Vorlage-Kopie (5.63).
//
// Sichert ab:
//   • weekStartIso: Montag-Anker (Mo/Mi/So derselben Woche → gleicher Montag).
//   • weekDayIsos / previousWeekDayIsos: 7 Tage Mo..So, Vorwoche.
//   • Merker (week-plan.ts): markWeekHandled/isWeekHandled, Kappen alter Wochen —
//     relativ zur AKTUELLEN Woche (eine weit entfernte Markierung wirft die
//     laufende Woche nicht raus, step-f #15); Lesen über das Nachhol-Brett.
//   • isWeekPlanImpulseDue: behandelt → false, ganz vergangene Woche → false,
//     aktuelle + nächste unbehandelte Woche → true, übernächste → false (step-d #23).
//   • copyPreviousWeekMeals: kopiert je Wochentag, überträgt Slot, Dubletten-Schutz.
//
// Anker: 2026-07-17 ist ein Freitag → Wochen-Montag = 2026-07-13.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/week-plan.smoke.mjs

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

// 3642aa: card 14 lives in the core's cards module (card 0.134.5), which the
// app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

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
markWeekHandled("2026-07-15", "2026-07-17"); // gleiche Woche wie 07-17
ok(isWeekHandled("2026-07-17"), "nach Merken: jeder Tag der Woche gilt als behandelt");
ok(!isWeekHandled("2026-07-24"), "andere Woche bleibt unbehandelt");

// Kappen: eine sehr alte Woche wird beim Merken einer aktuellen entfernt.
store.clear();
markWeekHandled("2020-01-08", "2026-07-17");    // Woche 2020-01-06
markWeekHandled("2026-07-15", "2026-07-17");    // Woche 2026-07-13 → alte fällt raus
const handled = loadHandledWeeks();
ok(handled.includes("2026-07-13"), "aktuelle Woche gemerkt");
ok(!handled.includes("2020-01-06"), "uralte Woche gekappt");

// Kappen relativ zur AKTUELLEN Woche (step-f #15): eine weit entfernte Woche
// markieren wirft die laufende Woche NICHT raus.
store.clear();
markWeekHandled("2026-07-17", "2026-07-17");    // laufende Woche
markWeekHandled("2026-12-16", "2026-07-17");    // 22 Wochen voraus
ok(isWeekHandled("2026-07-17"), "Merker der laufenden Woche überlebt eine weit entfernte Markierung");
ok(isWeekHandled("2026-12-16"), "weit entfernte Woche ebenfalls gemerkt");
markWeekHandled("2026-05-20", "2026-07-17");    // 8 Wochen vor der laufenden: bleibt (Grenze)
markWeekHandled("2026-05-13", "2026-07-17");    // 9 Wochen davor: fällt raus
ok(loadHandledWeeks().includes("2026-05-18"), "Woche genau 8 Wochen vor der laufenden bleibt");
ok(!loadHandledWeeks().includes("2026-05-11"), "Woche 9 Wochen vor der laufenden fällt raus");

// Lesen über das Nachhol-Brett: ein vom vollen Speicher abgelehnter Merker gilt
// diese Sitzung trotzdem (sonst käme das Banner sofort zurück).
store.clear();
const realSet = localStorage.setItem;
localStorage.setItem = () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; };
markWeekHandled("2026-07-17", "2026-07-17");
localStorage.setItem = realSet;
ok(store.get("aregoland_week_plan_handled") === undefined, "Speicher voll: nichts im localStorage");
ok(isWeekHandled("2026-07-17"), "Speicher voll: Merker wird trotzdem gesehen (readLocal / Nachhol-Brett)");
const { resetLocalWriteState } = await import("../src/app/lib/local-store.ts");
resetLocalWriteState();

// ── isWeekPlanImpulseDue ─────────────────────────────────────────────────────
store.clear();
ok(isWeekPlanImpulseDue("2026-07-17", "2026-07-17"), "aktuelle unbehandelte Woche → Impuls fällig");
ok(isWeekPlanImpulseDue("2026-07-24", "2026-07-17"), "nächste unbehandelte Woche → Impuls fällig");
ok(isWeekPlanImpulseDue("2026-07-20", "2026-07-19"), "Sonntag: nächste Woche (ab morgen) → Impuls fällig");
ok(!isWeekPlanImpulseDue("2026-07-31", "2026-07-17"), "übernächste Woche → kein Impuls (nur hingeblättert)");
ok(!isWeekPlanImpulseDue("2026-12-16", "2026-07-17"), "weit entfernte Woche → kein Impuls");
ok(!isWeekPlanImpulseDue("2026-07-08", "2026-07-17"), "ganz vergangene Woche → kein Impuls");
// Jahreswechsel: Woche 2026-12-28..2027-01-03, nächste ab 2027-01-04.
ok(isWeekPlanImpulseDue("2027-01-06", "2026-12-30"), "nächste Woche über den Jahreswechsel → Impuls fällig");
// Zeitumstellung (Ende Oktober): nächste Woche bleibt nächste Woche.
ok(isWeekPlanImpulseDue("2026-10-28", "2026-10-23"), "nächste Woche über die Zeitumstellung → Impuls fällig");
ok(!isWeekPlanImpulseDue("2026-11-02", "2026-10-23"), "übernächste Woche über die Zeitumstellung → kein Impuls");
markWeekHandled("2026-07-17", "2026-07-17");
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

// ── 5808: the dialog's texts say what the app really does ──────────────────
// The intro names the dialog's step count (it once said three while there were
// two), and the empty-time-block hint points at the place where time blocks
// really live (Einstellungen › Alltag › Wochenansicht) — the Alltag header has
// no ➕ with „Zeitblöcke". Checked in every language file.
{
  const { readFileSync, readdirSync } = await import("node:fs");
  const { WEEK_PLAN_STEP_COUNT: stepCount } = await import("../src/app/lib/week-plan.ts");
  const dialog = readFileSync(new URL("../src/app/components/WeekPlanDialog.tsx", import.meta.url), "utf8");
  ok(/const STEP_COUNT = WEEK_PLAN_STEP_COUNT;/.test(dialog), "the dialog's step dots follow WEEK_PLAN_STEP_COUNT");
  const words = { 2: { de: "zwei", en: "two" }, 3: { de: "drei", en: "three" }, 4: { de: "vier", en: "four" } };
  ok(Boolean(words[stepCount]), `STEP_COUNT ${stepCount} has a number word here (extend the table)`);
  const dir = new URL("../src/i18n/locales/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const lang = file.replace(/\.json$/, "");
    const d = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    const intro = d.day?.weekPlanIntro ?? "";
    const none = d.day?.weekPlanBlocksNone ?? "";
    if (words[stepCount]?.[lang]) ok(intro.toLowerCase().includes(words[stepCount][lang]), `${lang}: weekPlanIntro names ${stepCount} steps`);
    ok(!none.includes("➕"), `${lang}: weekPlanBlocksNone points at no ➕`);
    ok(none.includes(d.settings?.title ?? "\u0000") && none.includes(d.dashboard?.calendar ?? "\u0000"), `${lang}: weekPlanBlocksNone names Einstellungen › Alltag`);
  }
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
