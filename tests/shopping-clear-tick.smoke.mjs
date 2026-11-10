// Einkaufsliste — „Erledigtes aufräumen" hält, Haken belebt nichts wieder,
// Kochbuch/Essensplan legen erst ab und spiegeln dann (5.62/5.61, Audit 2944 step-f).
//
// Sichert ab:
//   • #2  clearBoughtItems vermerkt `clearedAt`; reconcileFromMealPlan belebt eine
//         weggeräumte Rezept-Zeile NICHT für schon geplante Essen, wohl aber für ein
//         danach geplantes (dann ohne alten Kauf-Haken); fällt das neue Essen wieder
//         weg, geht die Zeile wieder. `clearedAt` reist mit (Paket + Merge, nur vorwärts).
//   • #4  setBought hebt `updatedAt` nicht; ein Haken (t2) belebt einen auf dem anderen
//         Gerät gelöschten Eintrag (t1) nicht wieder; ein manueller Eintrag bleibt
//         auch gegen einen neueren „lebenden" Stand eines älteren Geräts gelöscht;
//         `shoppingItemChangedAt` zählt den Haken für den Verteiler mit.
//   • #7  addRecipe/addMeal/removeMeal/updateRecipe liefern bei vollem Speicher
//         `undefined`/`false`; copyPreviousWeekMeals zählt nur Abgelegtes.
//
// Läuft als:  TZ=Europe/Berlin npx tsx tests/shopping-clear-tick.smoke.mjs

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
  loadShoppingItems,
  addManualItem,
  removeItem,
  setBought,
  isBought,
  clearBoughtItems,
  reconcileFromMealPlan,
  mergeShoppingItem,
  shoppingItemChangedAt,
  applyReceivedShoppingList,
  buildShoppingPayload,
} = await import("../src/app/lib/shopping-list.ts");
const { addRecipe, updateRecipe, removeRecipe, loadRecipes } = await import("../src/app/lib/recipes.ts");
const { addMeal, removeMeal, loadMealPlan } = await import("../src/app/lib/meal-plan.ts");
const { copyPreviousWeekMeals } = await import("../src/app/lib/week-plan.ts");
const { resetLocalWriteState } = await import("../src/app/lib/local-store.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 3));
const row = (id) => loadShoppingItems().find((i) => i.id === id);
const me = { deviceId: "meDev", name: "Ich" };
const fresh = () => {
  store.clear();
  resetLocalWriteState();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
};

// ── #2 „Erledigtes aufräumen" hält für Rezept-Zeilen ─────────────────────────
fresh();
const soup = addRecipe({ name: "Suppe", ingredients: [{ id: "i1", name: "Karotten" }, { id: "i2", name: "Lauch" }] });
const pizza = addRecipe({ name: "Pizza", ingredients: [{ id: "j1", name: "Mehl" }] });
addMeal({ date: "2099-01-01", title: "Suppe", recipeId: soup.id });
addMeal({ date: "2099-01-05", title: "Pizza", recipeId: pizza.id }); // hält den Plan nicht-leer
reconcileFromMealPlan();
ok(!!row("r:karotten") && !row("r:karotten").removed, "Rezept-Zeile angelegt");
setBought("r:karotten", me, true);
await tick();
ok(clearBoughtItems() === 1, "clearBoughtItems räumt genau die gekaufte Zeile weg");
const cleared = row("r:karotten");
ok(cleared.removed === true && typeof cleared.clearedAt === "string", "weggeräumt: Grabstein + clearedAt");
ok(!row("r:lauch").removed, "ungekaufte Zeile bleibt");
reconcileFromMealPlan();
ok(row("r:karotten").removed === true, "Neuberechnung belebt die weggeräumte Zeile NICHT wieder (gleiche Essen)");
const before = JSON.stringify(loadShoppingItems());
reconcileFromMealPlan();
ok(JSON.stringify(loadShoppingItems()) === before, "weitere Neuberechnung bleibt still (idempotent)");

await tick();
const soup2 = addMeal({ date: "2099-01-08", title: "Suppe", recipeId: soup.id }); // NEU geplant
reconcileFromMealPlan();
const revived = row("r:karotten");
ok(revived && !revived.removed, "neu geplantes Essen holt die Zutat zurück");
ok(!isBought(revived), "zurückgeholte Zeile steht NICHT als gekauft da (alter Haken zurückgenommen)");
ok(revived.recipeRefs.find((r) => r.recipeName === "Suppe").count === 2, "Zähler zählt beide Suppen");

removeMeal(soup2.id);
reconcileFromMealPlan();
ok(row("r:karotten").removed === true, "fällt das neue Essen weg, geht die Zeile wieder (nur Aufgeräumtes übrig)");

// Ohne Aufräumen: weggefallene Zeile kommt bei Wieder-Planung wie bisher zurück.
removeMeal(loadMealPlan().find((m) => m.recipeId === soup.id).id);
reconcileFromMealPlan();
ok(row("r:lauch").removed === true, "nicht mehr geplante Zeile → Grabstein (ohne clearedAt)");
ok(!row("r:lauch").clearedAt, "kein clearedAt ohne Aufräumen");
addMeal({ date: "2099-01-09", title: "Suppe", recipeId: soup.id });
reconcileFromMealPlan();
ok(!row("r:lauch").removed, "ungeräumte Zeile wird bei Wieder-Planung wiederbelebt (unverändert)");

// Haushalt: ein Mitglied räumt MEINE Zeile weg → mein Neurechnen belebt sie nicht.
fresh();
const chili = addRecipe({ name: "Chili", ingredients: [{ id: "c1", name: "Bohnen" }] });
addMeal({ date: "2099-02-01", title: "Chili", recipeId: chili.id });
reconcileFromMealPlan();
const mine = row("r:bohnen");
await tick();
const theirClear = new Date().toISOString();
applyReceivedShoppingList({
  items: [{ ...mine, boughtBy: [{ deviceId: "devB", name: "Ben", at: theirClear, bought: true }], removed: true, clearedAt: theirClear, updatedAt: theirClear }],
  members: [],
}, "devB");
ok(row("r:bohnen").removed === true && row("r:bohnen").clearedAt === theirClear, "Empfang: clearedAt des Mitglieds übernommen (Wire-Feld)");
reconcileFromMealPlan();
ok(row("r:bohnen").removed === true, "mein Neurechnen belebt die vom Mitglied weggeräumte Zeile nicht");
ok(buildShoppingPayload().items.find((i) => i.id === "r:bohnen").clearedAt === theirClear, "clearedAt reist im Paket mit");

// Merge: clearedAt wandert nur vorwärts, auch wenn der LWW-Sieger es nicht kennt (älteres Gerät).
const mA = { id: "r:x", key: "x", name: "X", origin: "recipe", boughtBy: [], updatedAt: "2026-01-01T00:00:00Z", removed: true, clearedAt: "2026-01-01T00:00:00Z" };
const mB = { id: "r:x", key: "x", name: "X", origin: "recipe", boughtBy: [], updatedAt: "2026-02-01T00:00:00Z" };
ok(mergeShoppingItem(mA, mB).clearedAt === "2026-01-01T00:00:00Z", "Merge: clearedAt bleibt, auch wenn der neuere Stand es nicht trägt");

// ── #4 Haken belebt keinen gelöschten Eintrag ────────────────────────────────
fresh();
const milk = addManualItem({ name: "Milch" });
const u0 = row(milk.id).updatedAt;
await tick();
setBought(milk.id, me, true);
ok(row(milk.id).updatedAt === u0, "setBought hebt updatedAt NICHT");
ok(shoppingItemChangedAt(row(milk.id)) > u0, "shoppingItemChangedAt zählt den Haken (für Verteiler/Historie)");

// Gerät B hakt ab (t2) einen Stand, den ich (t1) schon gelöscht habe.
fresh();
const bread = addManualItem({ name: "Brot" });
const snapshotB = JSON.parse(JSON.stringify(row(bread.id))); // B kennt den Stand vor dem Löschen
await tick();
removeItem(bread.id); // t1
await tick();
const t2 = new Date().toISOString();
const fromB = { ...snapshotB, boughtBy: [{ deviceId: "devB", name: "Ben", at: t2, bought: true }] }; // neuer Code: updatedAt unverändert
applyReceivedShoppingList({ items: [fromB], members: [] }, "devB");
ok(row(bread.id).removed === true, "Haken (t2) von B belebt den gelöschten Eintrag (t1) NICHT");
ok(row(bread.id).boughtBy.some((b) => b.deviceId === "devB"), "B's Haken bleibt im Grabstein vermerkt (Union)");
// Älteres Gerät: hebt beim Haken updatedAt → manueller Eintrag bleibt trotzdem gelöscht.
const fromOldB = { ...fromB, updatedAt: new Date(Date.now() + 1000).toISOString() };
applyReceivedShoppingList({ items: [fromOldB], members: [] }, "devB");
ok(row(bread.id).removed === true, "manueller Eintrag bleibt gelöscht, auch gegen den neueren Stand eines älteren Geräts");
// Umgekehrt: mein Grabstein schlägt beim Empfänger dessen lebenden, neueren Stand.
const live = { ...snapshotB, updatedAt: "2999-01-01T00:00:00Z" };
ok(mergeShoppingItem(live, row(bread.id)).removed === true, "Merge: Löschen gewinnt beim manuellen Eintrag in beide Richtungen");

// Rezept-Zeile: Grabstein t1, Haken t2 (neuer Code) → bleibt weg; Wiederbeleben durch den Eigentümer geht weiter.
const rTomb = { id: "r:y", key: "y", name: "Y", origin: "recipe", projectedBy: "devB", boughtBy: [], updatedAt: "2026-03-01T00:00:00Z", removed: true };
const rTick = { id: "r:y", key: "y", name: "Y", origin: "recipe", projectedBy: "devB", boughtBy: [{ deviceId: "devC", name: "C", at: "2026-03-02T00:00:00Z", bought: true }], updatedAt: "2026-02-01T00:00:00Z" };
ok(mergeShoppingItem(rTomb, rTick).removed === true, "Rezept-Zeile: späterer Haken belebt den Grabstein nicht");
const rRevive = { ...rTick, boughtBy: [], updatedAt: "2026-04-01T00:00:00Z" };
ok(!mergeShoppingItem(rTomb, rRevive).removed, "Rezept-Zeile: Wiederbeleben durch den Eigentümer (neueres updatedAt) gilt weiter");

// ── #7 erst ablegen, dann spiegeln ───────────────────────────────────────────
fresh();
const realSet = localStorage.setItem;
const full = () => { localStorage.setItem = () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }; };
const unfull = () => { localStorage.setItem = realSet; };
const okRecipe = addRecipe({ name: "Salat", ingredients: [] });
full();
ok(addRecipe({ name: "Kuchen", ingredients: [] }) === undefined, "addRecipe: voller Speicher → undefined");
ok(updateRecipe(okRecipe.id, { name: "Salat 2" }) === undefined, "updateRecipe: voller Speicher → undefined");
ok(removeRecipe(okRecipe.id) === false, "removeRecipe: voller Speicher → false");
ok(addMeal({ date: "2099-01-01", title: "Salat" }) === undefined, "addMeal: voller Speicher → undefined");
unfull();
ok(JSON.parse(store.get("aregoland_recipes")).length === 1, "nichts Halbes im Speicher");
resetLocalWriteState();
ok(loadRecipes().length === 1, "nach dem Aufräumen des Bretts: nur das abgelegte Rezept");
ok(removeRecipe("gibt-es-nicht") === false, "removeRecipe: unbekannte ID → false");

// copyPreviousWeekMeals zählt nur Abgelegtes.
fresh();
addMeal({ date: "2026-07-08", title: "Spaghetti" });
full();
ok(copyPreviousWeekMeals("2026-07-15") === 0, "copyPreviousWeekMeals: voller Speicher → 0 übernommen");
unfull();
resetLocalWriteState();
ok(copyPreviousWeekMeals("2026-07-15") === 1, "danach wieder: 1 übernommen");

// ── #13 wartende Einkaufsliste weckt den zentralen Wieder-Online-Anstoß ───────
fresh();
const { addShoppingPending } = await import("../src/app/lib/shopping-list.ts");
const { getRoomsWithPending } = await import("../src/app/lib/chats.ts");
// 4350c: the list waits in the travelling pot, addressed by the target device —
// the line is a pair room of THIS device.
const ME_SHOP = "aaaaaaaaaaaaaaaaaaaaaaaa", PEER_SHOP = "bbbbbbbbbbbbbbbbbbbbbbbb";
const roomShop = [ME_SHOP, PEER_SHOP].sort().join(":");
const shopMsg = { _t: "shopping_list_post", senderDeviceId: ME_SHOP, payload: { items: [], members: [] } };
store.set("aregoland_identity", JSON.stringify({ deviceId: ME_SHOP, displayName: "Ich" }));
addShoppingPending(roomShop, shopMsg);
ok((await getRoomsWithPending()).includes(roomShop), "getRoomsWithPending sieht die Einkaufslisten-Warteschlange");
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: ME_SHOP, displayName: "Ich" }));
full();
addShoppingPending(roomShop, shopMsg); // abgelehnt → Nachhol-Brett des Topfs
unfull();
ok((await getRoomsWithPending()).includes(roomShop), "… auch wenn sie nur auf dem Nachhol-Brett liegt (readLocal statt localStorage)");
resetLocalWriteState();

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
