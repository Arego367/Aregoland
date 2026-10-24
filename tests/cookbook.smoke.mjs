// Kochbuch & Essensplan — CRUD + reine Helfer (5.61).
//
// Sichert ab:
//   • Rezept-CRUD (recipes.ts): add erzeugt id/createdAt/updatedAt, update stempelt
//     updatedAt neu + merged, remove entfernt; loadRecipes/getRecipe.
//   • findRecipeByName: exakter Treffer, Groß/Klein egal, getrimmt, leer → undefined.
//   • Essensplan-CRUD (meal-plan.ts): addMeal, getMealsForDay filtert nach Tag,
//     updateMeal, removeMeal.
//   • mealDisplayName: lebender Rezept-Name wenn recipeId auflösbar, sonst
//     title-Schnappschuss (gelöschtes Rezept, reiner Freitext).
//
// (Der P2P-Sync selbst wird — wie alle Sync-Stränge — über 2 Geräte vom Tester
//  geprüft; die Sync-Töpfe werden hier bewusst NICHT registriert, syncUpsert/
//  syncRemove laufen dann als No-Op.)
//
// Läuft als:  npx tsx tests/cookbook.smoke.mjs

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
  loadRecipes,
  getRecipe,
  addRecipe,
  updateRecipe,
  removeRecipe,
  findRecipeByName,
} = await import("../src/app/lib/recipes.ts");
const {
  loadMealPlan,
  getMealsForDay,
  addMeal,
  updateMeal,
  removeMeal,
  mealDisplayName,
} = await import("../src/app/lib/meal-plan.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

// ── Rezept-CRUD ──────────────────────────────────────────────────────────────
store.clear();
ok(loadRecipes().length === 0, "leeres Kochbuch startet leer");

const r1 = addRecipe({
  name: "Spaghetti Bolognese",
  ingredients: [
    { id: "i1", name: "Spaghetti", store: "Rewe", amount: "500 g" },
    { id: "i2", name: "Hackfleisch" },
  ],
});
ok(!!r1.id && !!r1.createdAt && !!r1.updatedAt, "addRecipe erzeugt id/createdAt/updatedAt");
ok(loadRecipes().length === 1, "Rezept ist gespeichert");
ok(getRecipe(r1.id)?.name === "Spaghetti Bolognese", "getRecipe findet per ID");
ok(getRecipe(r1.id)?.ingredients.length === 2, "Zutaten sind mitgespeichert");
ok(getRecipe(r1.id)?.ingredients[0].store === "Rewe", "Laden ist mitgespeichert");
ok(getRecipe(r1.id)?.ingredients[0].amount === "500 g", "Menge als Freitext mitgespeichert");

const before = getRecipe(r1.id).updatedAt;
const r1b = updateRecipe(r1.id, { name: "Spaghetti Napoli" });
ok(r1b?.name === "Spaghetti Napoli", "updateRecipe ändert den Namen");
ok(r1b.updatedAt >= before, "updateRecipe stempelt updatedAt neu");
ok(getRecipe(r1.id).ingredients.length === 2, "update behält unveränderte Felder (Zutaten)");

removeRecipe(r1.id);
ok(loadRecipes().length === 0, "removeRecipe entfernt das Rezept");
ok(updateRecipe("does-not-exist", { name: "x" }) === undefined, "update auf Unbekanntes → undefined");

// ── findRecipeByName ─────────────────────────────────────────────────────────
store.clear();
addRecipe({ name: "Pizza", ingredients: [] });
const rs = loadRecipes();
ok(findRecipeByName(rs, "Pizza")?.name === "Pizza", "exakter Namenstreffer");
ok(findRecipeByName(rs, "pizza")?.name === "Pizza", "Namenstreffer Groß/Klein egal");
ok(findRecipeByName(rs, "  Pizza  ")?.name === "Pizza", "Namenstreffer getrimmt");
ok(findRecipeByName(rs, "Nudeln") === undefined, "kein Treffer → undefined");
ok(findRecipeByName(rs, "   ") === undefined, "leerer Name → undefined");

// ── Essensplan-CRUD ──────────────────────────────────────────────────────────
store.clear();
ok(loadMealPlan().length === 0, "leerer Essensplan startet leer");

const m1 = addMeal({ date: "2026-07-15", title: "Spaghetti" });
addMeal({ date: "2026-07-15", title: "Salat" });
addMeal({ date: "2026-07-16", title: "Suppe" });
ok(!!m1.id && !!m1.createdAt && !!m1.updatedAt, "addMeal erzeugt id/createdAt/updatedAt");
ok(getMealsForDay("2026-07-15").length === 2, "getMealsForDay filtert korrekt (2 am 15.)");
ok(getMealsForDay("2026-07-16").length === 1, "getMealsForDay filtert korrekt (1 am 16.)");
ok(getMealsForDay("2026-07-17").length === 0, "getMealsForDay leer für Tag ohne Essen");

const m1b = updateMeal(m1.id, { timeBlockId: "block-lunch" });
ok(m1b?.timeBlockId === "block-lunch", "updateMeal setzt Mahlzeit-Slot");

removeMeal(m1.id);
ok(getMealsForDay("2026-07-15").length === 1, "removeMeal entfernt genau einen Eintrag");

// ── mealDisplayName ──────────────────────────────────────────────────────────
const recipe = { id: "rec-1", name: "Lasagne", ingredients: [], createdAt: "x" };
const linked = { id: "mm1", date: "2026-07-15", title: "Lasagne (alt)", recipeId: "rec-1", createdAt: "x" };
const orphan = { id: "mm2", date: "2026-07-15", title: "Auflauf", recipeId: "rec-gone", createdAt: "x" };
const freetext = { id: "mm3", date: "2026-07-15", title: "Reste", createdAt: "x" };
ok(mealDisplayName(linked, [recipe]) === "Lasagne", "Anzeige nutzt LEBENDEN Rezept-Namen (folgt Umbenennung)");
ok(mealDisplayName(orphan, [recipe]) === "Auflauf", "gelöschtes Rezept → title-Schnappschuss");
ok(mealDisplayName(freetext, [recipe]) === "Reste", "Freitext-Essen ohne recipeId → title");

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
