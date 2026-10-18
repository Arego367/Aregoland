// Kochen — the rules behind the tile (0.1.106, card 5.61).
//
// Holds:
//   • allergens: stems and whole words mark („Haselnussmus" → Nüsse, „Eier" → Ei),
//     the listed compounds do not („Kokosmilch" is no Milch, „Reis" is no Ei).
//   • saved filters: meal = one of, sort = all of, favourites, without my
//     allergens; „Alle Rezepte" (null) lets everything through.
//   • the list: favourites first only when wanted; grouped by meal, a recipe
//     with two meals under both, one without a known meal last.
//   • amounts scale by their leading number; ingredients group by „Meine Läden".
//   • settings: factory meals/sorts/„Favoriten", shops seeded from existing
//     recipes, unknown parts dropped, „all" can never be stored as a filter.
//
// Runs as:  npx tsx tests/cooking.smoke.mjs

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

const { allergensOfIngredient, allergensOfIngredients } = await import("../src/app/lib/allergens.ts");
const { recipeFits, visibleRecipes, sectionsByMeal, scaleAmount, ingredientsByShop, kcalPerServing, stepsFromText, servingsOf } = await import("../src/app/lib/cooking.ts");
const { addRecipe } = await import("../src/app/lib/recipes.ts");
const { loadCookingSettings, normalizeCookingSettings, updateCookingSettings, emptyFilter } = await import("../src/app/lib/cooking-settings.ts");

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  FAIL ${label}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log("allergens");
ok(eq(allergensOfIngredient("Haselnussmus"), ["nuts"]), "Haselnussmus → nuts");
ok(eq(allergensOfIngredient("Eier"), ["egg"]), "Eier → egg");
ok(eq(allergensOfIngredient("Reis"), []), "Reis → nothing");
ok(eq(allergensOfIngredient("Kokosmilch"), []), "Kokosmilch → nothing");
ok(eq(allergensOfIngredient("Erdnussbutter"), ["peanuts"]), "Erdnussbutter → peanuts only");
ok(eq(allergensOfIngredient("Spaghetti"), ["gluten"]), "Spaghetti → gluten");
ok(eq(allergensOfIngredients(["Parmesan", "Mehl", "Milch"]), ["gluten", "milk"]), "a recipe: each once, regulation order");

const r = (id, extra) => ({ id, name: id, ingredients: [], createdAt: "2026-10-18T00:00:00Z", ...extra });
const pancakes = r("Pfannkuchen", { meals: ["breakfast", "dinner"], sorts: ["vegetarian", "sweet"], favorite: true, ingredients: [{ id: "1", name: "Mehl" }] });
const muesli = r("Müsli", { meals: ["breakfast"], sorts: ["vegetarian", "quick"], ingredients: [{ id: "2", name: "Haselnüsse" }] });
const salad = r("Kartoffelsalat", { meals: [], sorts: ["side"] });
const all = [salad, muesli, pancakes];

console.log("filters");
const f = (o) => ({ ...emptyFilter("f"), name: "f", ...o });
ok(recipeFits(salad, null, []), "„Alle Rezepte\" lets everything through");
ok(recipeFits(pancakes, f({ meals: ["dinner", "lunch"] }), []) && !recipeFits(muesli, f({ meals: ["dinner"] }), []), "meal: one of them must fit");
ok(recipeFits(muesli, f({ sorts: ["vegetarian", "quick"] }), []) && !recipeFits(pancakes, f({ sorts: ["vegetarian", "quick"] }), []), "sort: all of them must fit");
ok(recipeFits(pancakes, f({ favoritesOnly: true }), []) && !recipeFits(muesli, f({ favoritesOnly: true }), []), "only favourites");
ok(!recipeFits(muesli, f({ withoutMyAllergens: true }), ["nuts"]) && recipeFits(muesli, f({ withoutMyAllergens: true }), []), "without my allergens");

console.log("list");
const view = (favoritesFirst) => ({ allergens: [], view: { mode: "tiles", groupByMeal: true, favoritesFirst } });
ok(visibleRecipes(all, null, view(true), "", "de")[0].id === "Pfannkuchen", "favourites first");
ok(eq(visibleRecipes(all, null, view(false), "", "de").map((x) => x.id), ["Kartoffelsalat", "Müsli", "Pfannkuchen"]), "otherwise by name");
ok(eq(visibleRecipes(all, null, view(false), "nüsse", "de").map((x) => x.id), ["Müsli"]), "search finds an ingredient");
const meals = [{ id: "breakfast", factory: "breakfast" }, { id: "lunch", factory: "lunch" }, { id: "dinner", factory: "dinner" }];
const secs = sectionsByMeal(visibleRecipes(all, null, view(false), "", "de"), meals);
ok(eq(secs.map((s) => [s.meal?.id ?? null, s.recipes.map((x) => x.id)]), [["breakfast", ["Müsli", "Pfannkuchen"]], ["dinner", ["Pfannkuchen"]], [null, ["Kartoffelsalat"]]]), "grouped by meal; two meals → under both; none → last");

console.log("recipe page");
ok(scaleAmount("500 g", 1.5) === "750 g", "500 g × 1.5");
ok(scaleAmount("1,5 l", 2) === "3 l", "1,5 l × 2");
ok(scaleAmount("1/2 TL", 2) === "1 TL", "1/2 TL × 2");
ok(scaleAmount("eine Prise", 3) === "eine Prise", "no number stays");
const groups = ingredientsByShop([{ id: "a", name: "A", store: "Aldi" }, { id: "b", name: "B" }, { id: "c", name: "C", store: "edeka" }, { id: "d", name: "D", store: "Kiosk" }], ["Edeka", "Aldi"]);
ok(eq(groups.map((g) => g.shop), ["Edeka", "Aldi", "Kiosk", ""]), "shops in „Meine Läden\" order, unknown after, „Egal wo\" last");
ok(kcalPerServing(r("k", { servings: 2, ingredients: [{ id: "1", name: "x", kcal: 1000 }, { id: "2", name: "y", kcal: 234 }] })) === 620, "kcal per serving, rounded to tens");
ok(kcalPerServing(r("k", {})) === null, "no kcal → null");
ok(servingsOf(r("s", {})) === 4 && servingsOf(r("s", { servings: 2 })) === 2, "servings default 4");
ok(eq(stepsFromText("Schneiden.\n\n  Kochen. \n"), ["Schneiden.", "Kochen."]), "steps one per line");

console.log("settings");
addRecipe({ name: "Alt", ingredients: [{ id: "x", name: "Brot", store: "Bäcker" }, { id: "y", name: "Wurst", store: "bäcker" }] });
const s0 = loadCookingSettings();
ok(eq(s0.meals.map((m) => m.id), ["breakfast", "snack", "lunch", "dinner"]), "factory meals");
ok(s0.sorts.length === 7 && s0.filters.length === 1 && s0.filters[0].factory === "favorites", "factory sorts and „Favoriten\"");
ok(eq(s0.shops, ["Bäcker"]), "shops seeded from existing recipes, once");
ok(s0.kcal === false, "kcal off by default");
ok(updateCookingSettings((s) => ({ ...s, filters: [...s.filters, { ...emptyFilter("all"), name: "x" }, { ...emptyFilter("n"), name: "Abends", meals: ["dinner"] }] })), "write goes through");
const s1 = loadCookingSettings();
ok(eq(s1.filters.map((x) => x.id), ["favorites", "n"]), "„all\" can never be stored as a filter");
const n = normalizeCookingSettings({ meals: [{ id: "m", name: "  " }, { id: "z", name: "Brunch", from: "25:00" }], allergens: ["nuts", "nope", "nuts"], view: { mode: "weird" } });
ok(eq(n.meals, [{ id: "z", name: "Brunch" }]), "nameless meal dropped, bad time dropped");
ok(eq(n.allergens, ["nuts"]) && n.view.mode === "tiles", "unknown allergen and view mode dropped");

console.log("part 2: time blocks, Vorräte, Alltag option");
const { mealBlocksPlan } = await import("../src/app/lib/cooking-blocks.ts");
const { shoppingEffect, addDaysIso } = await import("../src/app/lib/cooking.ts");
const nameOf = (m) => m.name ?? m.factory;
const other = { id: "work", name: "Arbeit", daysOfWeek: [0], startTime: "08:00", endTime: "16:00", isInterruptible: false, priority: 0 };
const mealsS = { meals: [{ id: "breakfast", factory: "breakfast", from: "07:00", to: "07:30" }, { id: "x", name: "Ohne Zeit" }], mealBlocks: true };
const planned = mealBlocksPlan([other], mealsS, nameOf);
ok(eq(planned.map((b) => b.id), ["work", "cooking-meal-breakfast"]) && planned[1].blockType === "meal" && planned[1].daysOfWeek.length === 7, "on: one daily „Essen\" block per meal with times, others untouched");
const renamed = mealBlocksPlan([planned[1], other], { ...mealsS, meals: [{ id: "breakfast", name: "Morgens", from: "06:30", to: "07:00" }] }, nameOf);
ok(renamed[0].id === "cooking-meal-breakfast" && renamed[0].name === "Morgens" && renamed[0].startTime === "06:30", "a changed meal changes its block in place");
ok(eq(mealBlocksPlan(planned, { ...mealsS, mealBlocks: false }, nameOf).map((b) => b.id), ["work"]), "off: Kochen's blocks go, the others stay");
ok(eq(shoppingEffect([pancakes, muesli], new Set(["mehl"])), { onList: 1, inStock: 1 }), "shopping effect counts each ingredient once, „da\" apart");
ok(addDaysIso("2026-10-31", 1) === "2026-11-01" && addDaysIso("2026-01-01", -1) === "2025-12-31", "addDaysIso across month and year");

const sl = await import("../src/app/lib/shopping-list.ts");
const dl = await import("../src/app/lib/day-layout.ts");
const mp = await import("../src/app/lib/meal-plan.ts");
ok(eq(dl.loadDayLayout().cooking, { use: true, suggest: true, shop: true }), "Alltag option defaults on (as Alltag behaved before)");
ok(sl.setPantryState("Salz", "full") && sl.isStocked("salz"), "Vorrat „da\"");
ok(sl.setPantryState("Salz", "low") && !sl.isStocked("salz") && sl.isInPantry("salz"), "„knapp\" is no longer „da\"");
localStorage.setItem("aregoland_shopping_pantry", JSON.stringify([{ id: "zucker", name: "Zucker" }]));
ok(sl.pantryStateOf(sl.loadPantry()[0]) === "full", "an old „Immer im Vorrat\" entry reads as „da\"");
const pan = addRecipe({ name: "Kuchen", ingredients: [{ id: "1", name: "Zucker" }, { id: "2", name: "Butter" }] });
const tday = sl.todayIso();
mp.addMeal({ date: tday, title: "Kuchen", recipeId: pan.id });
sl.reconcileFromMealPlan();
const onList = () => sl.loadShoppingItems().filter((i) => !i.removed && i.origin === "recipe").map((i) => i.key).sort();
ok(eq(onList(), ["butter"]), "planned recipe → its ingredients on the list, „da\" skipped");
dl.updateDayLayout((l) => ({ ...l, cooking: { ...l.cooking, shop: false } }));
sl.reconcileFromMealPlan();
ok(eq(onList(), []), "„Zutaten auf die Einkaufsliste\" off → the projected rows go");
dl.updateDayLayout((l) => ({ ...l, cooking: { ...l.cooking, shop: true } }));
sl.setPantryState("Zucker", "empty");
sl.reconcileFromMealPlan();
ok(eq(onList(), ["butter", "zucker"]), "„leer\" lets the ingredient onto the list again");

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\ncooking: all green");
