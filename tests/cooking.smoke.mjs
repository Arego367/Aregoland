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

// 3642aa: card 14 lives in the core's cards module (card 0.134.5), which the
// app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const { allergensOfIngredient, allergensOfIngredients } = await import("../src/app/lib/allergens.ts");
const { recipeFits, visibleRecipes, sectionsByMeal, scaleAmount, ingredientsByShop, kcalPerServing, splitAmount, joinAmount, servingsOf } = await import("../src/app/lib/cooking.ts");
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
ok(scaleAmount("500 ml", 2) === "1 l", "500 ml × 2 rolls over to 1 l");
ok(scaleAmount("500 g Mehl", 2.5) === "1,25 kg Mehl", "500 g × 2.5 rolls over to 1,25 kg");
ok(scaleAmount("250 ml", 2) === "500 ml", "under 1000 stays ml");
ok(scaleAmount("500 gute Tomaten", 2) === "1000 gute Tomaten", "a word starting with g is no unit");
ok(scaleAmount("1 Prise", 2) === "2 Prisen", "1 Prise × 2 → 2 Prisen (3905)");
ok(scaleAmount("2 Prisen", 0.5) === "1 Prise", "2 Prisen × 0.5 → 1 Prise");
ok(scaleAmount("1 Zehe Knoblauch", 3) === "3 Zehen Knoblauch", "Zehe follows the number, rest kept");
ok(scaleAmount("1 Dose", 2) === "2 Dosen" && scaleAmount("1 Scheibe", 2) === "2 Scheiben", "Dose, Scheibe");
ok(scaleAmount("1 Bund", 2) === "2 Bund" && scaleAmount("1 Stück", 2) === "2 Stück", "Bund and Stück keep their form");
ok(scaleAmount("1 Tüte", 2) === "2 Tüten", "umlaut unit found");
ok(scaleAmount("1 pinch", 2) === "2 pinches" && scaleAmount("1 clove", 2) === "2 cloves", "English count units");
ok(scaleAmount("1 Prise", 1.4) === "1,4 Prisen", "more than one is plural");
const groups = ingredientsByShop([{ id: "a", name: "A", store: "Aldi" }, { id: "b", name: "B" }, { id: "c", name: "C", store: "edeka" }, { id: "d", name: "D", store: "Kiosk" }], ["Edeka", "Aldi"]);
ok(eq(groups.map((g) => g.shop), ["Edeka", "Aldi", "Kiosk", ""]), "shops in „Meine Läden\" order, unknown after, „Egal wo\" last");
ok(kcalPerServing(r("k", { servings: 2, ingredients: [{ id: "1", name: "x", kcal: 1000 }, { id: "2", name: "y", kcal: 234 }] })) === 620, "kcal per serving, rounded to tens");
ok(kcalPerServing(r("k", {})) === null, "no kcal → null");
ok(servingsOf(r("s", {})) === 4 && servingsOf(r("s", { servings: 2 })) === 2, "servings default 4");
ok(eq(splitAmount("500 g"), { number: "500", unit: "g" }), "amount splits into number and unit");
ok(eq(splitAmount("1,5 EL"), { number: "1,5", unit: "EL" }) && eq(splitAmount("1 / 2 Tasse"), { number: "1/2", unit: "Tasse" }), "decimal and fraction numbers split");
ok(eq(splitAmount("eine Prise"), { number: "", unit: "eine Prise" }) && eq(splitAmount(undefined), { number: "", unit: "" }), "an amount without a number is all unit, nothing lost");
ok(joinAmount("2", "Tasse") === "2 Tasse" && joinAmount("", "") === "" && joinAmount("3", "") === "3", "number and unit join into one amount text");
ok(scaleAmount(joinAmount("2", "Tasse"), 2) === "4 Tassen", "a joined amount still scales with persons");

console.log("settings");
addRecipe({ name: "Alt", ingredients: [{ id: "x", name: "Brot", store: "Bäcker" }, { id: "y", name: "Wurst", store: "bäcker" }] });
const s0 = loadCookingSettings();
ok(eq(s0.meals.map((m) => m.id), ["breakfast", "snack", "lunch", "dinner"]), "factory meals");
ok(s0.sorts.length === 7 && s0.filters.length === 1 && s0.filters[0].factory === "favorites", "factory sorts and „Favoriten\"");
ok(eq(s0.shops, ["Bäcker"]), "shops seeded from existing recipes, once");
ok(s0.kcal === false, "kcal off by default");
ok(eq(s0.units, []), "no own units by default (5262)");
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

console.log("part 3: import");
const ri = await import("../src/app/lib/recipe-import.ts");
ok(eq(ri.splitIngredientLine("500 g Hackfleisch"), { amount: "500 g", name: "Hackfleisch" }), "„500 g Hackfleisch\" → amount + name");
ok(eq(ri.splitIngredientLine("2 Eier"), { amount: "2", name: "Eier" }), "„2 Eier\" → amount 2");
ok(eq(ri.splitIngredientLine("½ TL Salz"), { amount: "1/2 TL", name: "Salz" }), "„½ TL Salz\"");
ok(eq(ri.splitIngredientLine("Salz, Pfeffer"), { name: "Salz, Pfeffer" }), "no amount stays a name");
const wt = [
  "{{:Kochbuch/_Vorlage/_RezeptBox",
  "|Portionen           = 4<!-- x -->",
  "|Vegetarisch         = Ja<!-- y -->",
  "}}",
  "'''Suppe'''",
  "== Zutaten ==",
  "* 800 g [[Kochbuch/ Kartoffel|Kartoffeln]]",
  "* 1 l Brühe",
  "== Zubereitung ==",
  "# Schälen.",
  "# 20 Minuten '''kochen'''.",
  "[[Kategorie:Kochbuch/ Alle Rezepte]]",
].join("\n");
const wr = ri.recipeFromWikitext("Kochbuch/ Kartoffelsuppe", wt);
ok(wr.name === "Kartoffelsuppe" && wr.servings === 4 && eq(wr.sorts, ["vegetarian"]), "wikitext: name, Portionen, Vegetarisch");
ok(eq(wr.ingredients.map((i) => [i.amount, i.name]), [["800 g", "Kartoffeln"], ["1 l", "Brühe"]]), "wikitext: ingredients without link markup");
ok(eq(wr.steps, ["Schälen.", "20 Minuten kochen."]), "wikitext: numbered steps, bold gone");
ok(wr.source.licence === "CC BY-SA 4.0" && wr.source.url === "https://de.wikibooks.org/wiki/Kochbuch/_Kartoffelsuppe", "wikitext: source and licence kept");
const prose = ri.recipeFromWikitext("Kochbuch/ Brei", "== Zutaten ==\n* Hafer\n== Zubereitung ==\nErst kochen.\n\nDann essen.");
ok(eq(prose.steps, ["Erst kochen.", "Dann essen."]), "wikitext: prose steps split by paragraph");
const html = '<html><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":["Recipe"],"name":"Ofengem&uuml;se","recipeYield":"2 Portionen","recipeIngredient":["400 g Kartoffeln","1 Feta"],"recipeInstructions":[{"@type":"HowToStep","text":"Schneiden."},{"@type":"HowToSection","itemListElement":[{"@type":"HowToStep","text":"Backen."}]}]}]}</script></html>';
const lr = ri.recipeFromHtml(html, "https://www.beispiel.de/rezept/1");
ok(lr && lr.servings === 2 && eq(lr.steps, ["Schneiden.", "Backen."]) && lr.ingredients.length === 2, "page: schema.org Recipe in @graph, sections flattened");
ok(lr && lr.source.name === "beispiel.de" && lr.source.url === "https://www.beispiel.de/rezept/1" && !lr.source.licence, "page: link kept as source, no licence");
ok(ri.recipeFromHtml("<html><p>Kein Rezept</p></html>", "https://x.de") === null, "page without recipe data → null");
ok((await ri.importFromLink("https://x.de")) === "no_native", "link import needs the native app");
const hitsFetch = async () => ({ ok: true, json: async () => ({ query: { search: [{ title: "Kochbuch/ Kartoffelsuppe" }, { title: "Kochbuch/ Vorlage/ RezeptBox" }] } }) });
ok(eq((await ri.searchWikibooks("Kartoffel", hitsFetch)).map((h) => h.name), ["Kartoffelsuppe"]), "search: template pages filtered, prefix cut");
const own = r("own", {}); const net = r("net", { source: { name: "Wikibooks-Kochbuch" } });
ok(recipeFits(own, f({ origin: "own" }), []) && !recipeFits(net, f({ origin: "own" }), []) && recipeFits(net, f({ origin: "net" }), []) && !recipeFits(own, f({ origin: "net" }), []), "filter origin: own vs from the net");
ok(loadCookingSettings().sources.wikibooks === true, "Wikibooks source on by default");

console.log("photo: text → recipe");
const rft = await import("../src/app/lib/recipe-from-text.ts");
const L = (text, conf = 90) => ({ text, confidence: conf, words: text.split(" ").map((w) => ({ text: w, confidence: conf })) });
const card = { text: "", lines: [L("Omas Apfelkuchen"), L("Zutaten"), L("200 g Mehl"), { ...L("3 Eier"), words: [{ text: "3", confidence: 41 }, { text: "Eier", confidence: 90 }] }, L("- 1 Prise Salz"), L("Zubereitung"), L("1. Alles verrühren."), L("2. Backen bei 180 Grad"), L("bis goldbraun.")] };
const pr = rft.recipeFromPhotoText(card);
ok(pr.name === "Omas Apfelkuchen", "photo: first non-amount line is the name");
ok(eq(pr.ingredients.map((i) => [i.amount, i.name]), [["200 g", "Mehl"], ["3", "Eier"], ["1 Prise", "Salz"]]), "photo: ingredients under „Zutaten\", list marks dropped");
ok(eq(pr.steps, ["Alles verrühren.", "Backen bei 180 Grad bis goldbraun."]), "photo: numbered steps, wrapped lines joined");
ok(pr.uncertainIds.length === 1 && pr.uncertainIds[0] === pr.ingredients[1].id, "photo: the amount read at 41 % is marked uncertain");
const plain = rft.recipeFromPhotoText({ text: "", lines: [L("Linsensuppe"), L("250 g Linsen"), L("1 l Brühe"), L("Linsen waschen und in der Brühe weich kochen. Dann würzen.")] });
ok(eq(plain.ingredients.map((i) => i.name), ["Linsen", "Brühe"]) && eq(plain.steps, ["Linsen waschen und in der Brühe weich kochen.", "Dann würzen."]), "photo without headings: amount lines, then sentences as steps");
ok(rft.recipeFromPhotoText({ text: "", lines: [] }) === null, "photo with no text → null");

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\ncooking: all green");
