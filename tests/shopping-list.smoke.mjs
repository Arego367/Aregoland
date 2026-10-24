// Einkaufsliste — Modell, Projektion, Merge, Vorrat (5.62).
//
// Sichert ab:
//   • Manuelle CRUD (addManualItem/updateItem/removeItem): id/key/origin/boughtBy.
//   • Kauf-Haken + Doppelkauf (setBought/buyers/isBought/isDoubleBuy) + Rücknahme.
//   • Merge (mergeBought/mergeShoppingItem): skalar LWW + boughtBy-Vereinigung —
//     zwei unabhängige Haken überleben (Doppelkauf), Rücknahme setzt sich per LWW.
//   • Vorrat (addToPantry/isInPantry/removeFromPantry/markAlwaysStocked).
//   • Projektion (computeNeededIngredients): Dedupe „eine Zutat = eine Zeile",
//     3x-Zähler, Vorrats-Filter, „heute und später"-Fenster, Laden/Menge.
//   • Neuberechnung (reconcileFromMealPlan): legt Rezept-Zeilen an, Kauf-Zustand +
//     manuelle Einträge überleben, nicht mehr geplante ungekaufte Zeilen fliegen
//     raus, gekaufte bleiben als Historie; idempotent (kein Sync-Lärm).
//   • groupByStore: Läden alphabetisch, „egal"-Fach zuletzt.
//
// (Der P2P-Sync selbst wird — wie alle Sync-Stränge — über 2 Geräte vom Tester
//  geprüft; die Sync-Töpfe werden hier NICHT registriert, syncUpsert/syncRemove
//  laufen als No-Op.)
//
// Läuft als:  npx tsx tests/shopping-list.smoke.mjs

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
  updateItem,
  removeItem,
  setBought,
  buyers,
  isBought,
  isDoubleBuy,
  mergeBought,
  mergeShoppingItem,
  loadPantry,
  isInPantry,
  addToPantry,
  removeFromPantry,
  markAlwaysStocked,
  computeNeededIngredients,
  reconcileFromMealPlan,
  groupByStore,
  normalizeName,
  loadShoppingMembers,
  activeMembers,
  addShoppingMember,
  removeShoppingMember,
  isHouseholdShared,
  shoppingRecipientDevices,
  mergeShoppingMembers,
  isShoppingSenderMember,
  applyReceivedShoppingList,
  buildShoppingPayload,
  announceShoppingList,
} = await import("../src/app/lib/shopping-list.ts");
const { addRecipe } = await import("../src/app/lib/recipes.ts");
const { addMeal, loadMealPlan, removeMeal } = await import("../src/app/lib/meal-plan.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

// ── Manuelle CRUD ────────────────────────────────────────────────────────────
store.clear();
ok(loadShoppingItems().length === 0, "leere Liste startet leer");
const a = addManualItem({ name: "Klopapier", store: "dm", amount: "2" });
ok(a.origin === "manual" && a.key === "klopapier" && Array.isArray(a.boughtBy) && a.boughtBy.length === 0, "manueller Eintrag: origin/key/leeres boughtBy");
ok(a.store === "dm" && a.amount === "2", "Laden + Menge gespeichert");
ok(a.id.startsWith("m:"), "manuelle ID zufällig (m:)");
ok(addManualItem({ name: "   " }) === undefined, "leerer Name → kein Eintrag");
const a2 = updateItem(a.id, { amount: "3", store: "" });
ok(a2.amount === "3" && a2.store === undefined && a2.origin === "manual", "update: Menge geändert, leerer Laden → undefined, origin bleibt");
removeItem(a.id);
ok(loadShoppingItems().filter((i) => !i.removed).length === 0, "removeItem: nicht mehr sichtbar");
ok(loadShoppingItems().length === 1 && loadShoppingItems()[0].removed === true, "removeItem: Löschung bleibt als Grabstein (P2P-Löschung reist mit)");

// ── Kauf-Haken + Doppelkauf ──────────────────────────────────────────────────
store.clear();
const it = addManualItem({ name: "Milch" });
ok(!isBought(it), "frisch nicht gekauft");
const b1 = setBought(it.id, { deviceId: "devA", name: "Anna" }, true);
ok(isBought(b1) && buyers(b1).length === 1 && buyers(b1)[0].name === "Anna", "ein Käufer, Name dran");
ok(!isDoubleBuy(b1), "ein Käufer → kein Doppelkauf");
const b2 = setBought(it.id, { deviceId: "devB", name: "Ben" }, true);
ok(isDoubleBuy(b2) && buyers(b2).length === 2, "zwei Käufer → Doppelkauf");
const b3 = setBought(it.id, { deviceId: "devA", name: "Anna" }, false);
ok(buyers(b3).length === 1 && buyers(b3)[0].deviceId === "devB", "Anna zurückgenommen → nur Ben");
ok(isBought(b3) && !isDoubleBuy(b3), "noch gekauft (Ben), kein Doppelkauf mehr");

// ── Merge (geteilt mit dem Verteiler-Empfang) ────────────────────────────────
const merged = mergeBought(
  [{ deviceId: "A", name: "Anna", at: "2026-01-01T00:00:00Z", bought: true }],
  [
    { deviceId: "A", name: "Anna", at: "2026-01-02T00:00:00Z", bought: false },
    { deviceId: "B", name: "Ben", at: "2026-01-01T00:00:00Z", bought: true },
  ],
);
ok(merged.length === 2, "mergeBought vereinigt über zwei Geräte");
ok(merged.find((x) => x.deviceId === "A").bought === false, "neuere Rücknahme gewinnt pro Gerät (LWW)");

const local = { id: "x", key: "k", name: "Alt", origin: "manual", boughtBy: [{ deviceId: "A", name: "A", at: "t1", bought: true }], updatedAt: "2026-01-01T00:00:00Z" };
const incoming = { id: "x", key: "k", name: "Neu", origin: "manual", boughtBy: [{ deviceId: "B", name: "B", at: "t1", bought: true }], updatedAt: "2026-01-02T00:00:00Z" };
const mm = mergeShoppingItem(local, incoming);
ok(mm.name === "Neu", "mergeShoppingItem: skalare Felder per LWW (neuer gewinnt)");
ok(mm.boughtBy.length === 2, "mergeShoppingItem: boughtBy vereinigt (Doppelkauf überlebt Merge)");
const mm2 = mergeShoppingItem(incoming, local); // umgekehrte Reihenfolge, gleicher Sieger
ok(mm2.name === "Neu" && mm2.boughtBy.length === 2, "Merge ist reihenfolgen-unabhängig");

// ── Vorrat ───────────────────────────────────────────────────────────────────
store.clear();
addToPantry("Salz");
ok(isInPantry("salz"), "Salz im Vorrat (normalisiert)");
ok(loadPantry().length === 1 && loadPantry()[0].name === "Salz", "Anzeige-Name erhalten");
addToPantry("  salz ");
ok(loadPantry().length === 1, "kein Duplikat (getrimmt/Groß-Klein)");
removeFromPantry("salz");
ok(!isInPantry("salz"), "removeFromPantry entfernt");

store.clear();
const oil = addManualItem({ name: "Öl" });
markAlwaysStocked(oil);
ok(isInPantry(normalizeName("Öl")), "markAlwaysStocked: Name in den Vorrat");
ok(loadShoppingItems().filter((i) => !i.removed).length === 0, "markAlwaysStocked: Eintrag nicht mehr sichtbar");

// ── Projektion (reiner Helfer) ───────────────────────────────────────────────
const recipes = [
  { id: "r1", name: "Spaghetti", ingredients: [{ id: "a", name: "Nudeln", store: "Rewe", amount: "500 g" }, { id: "b", name: "Tomaten" }], createdAt: "x" },
  { id: "r2", name: "Chili", ingredients: [{ id: "c", name: "tomaten" }, { id: "d", name: "Bohnen" }], createdAt: "x" },
];
const meals = [
  { id: "m1", date: "2099-01-01", title: "Spaghetti", recipeId: "r1", createdAt: "x" },
  { id: "m2", date: "2099-01-02", title: "Spaghetti", recipeId: "r1", createdAt: "x" },
  { id: "m3", date: "2099-01-03", title: "Spaghetti", recipeId: "r1", createdAt: "x" }, // 3x Spaghetti
  { id: "m4", date: "2099-01-04", title: "Chili", recipeId: "r2", createdAt: "x" },
  { id: "m5", date: "2099-01-05", title: "Chili", recipeId: "r2", createdAt: "x" }, // 2x Chili
  { id: "m6", date: "2000-01-01", title: "Spaghetti", recipeId: "r1", createdAt: "x" }, // Vergangenheit → ignoriert
  { id: "m7", date: "2099-06-01", title: "Reste", createdAt: "x" }, // Freitext, kein Rezept → ignoriert
];
const needed = computeNeededIngredients(meals, recipes, new Set(), "2026-07-17");
const byKey = Object.fromEntries(needed.map((n) => [n.key, n]));
ok(needed.length === 3, "3 Zutaten (Nudeln, Tomaten, Bohnen)");
ok(!!byKey["tomaten"], "Tomaten aus zwei Rezepten = EINE Zeile (Dedupe)");
ok(byKey["tomaten"].recipeRefs.find((r) => r.recipeName === "Spaghetti").count === 3, "3x Spaghetti gezählt");
ok(byKey["tomaten"].recipeRefs.find((r) => r.recipeName === "Chili").count === 2, "2x Chili gezählt");
ok(byKey["nudeln"].store === "Rewe" && byKey["nudeln"].amount === "500 g", "Laden + Menge aus dem Rezept");
ok(byKey["nudeln"].recipeRefs.find((r) => r.recipeName === "Spaghetti").count === 3, "vergangenes Essen zählt nicht mit (3, nicht 4)");
const needed2 = computeNeededIngredients(meals, recipes, new Set(["tomaten"]), "2026-07-17");
ok(!needed2.find((n) => n.key === "tomaten"), "Vorrats-Name filtert Tomaten aus der Projektion");

// ── Neuberechnung (Integration) ──────────────────────────────────────────────
store.clear();
const rc = addRecipe({ name: "Suppe", ingredients: [{ id: "i1", name: "Karotten", store: "Markt" }, { id: "i2", name: "Salz" }] });
const rp = addRecipe({ name: "Pizza", ingredients: [{ id: "j1", name: "Mehl" }] });
const soup1 = addMeal({ date: "2099-01-01", title: "Suppe", recipeId: rc.id });
const soup2 = addMeal({ date: "2099-01-02", title: "Suppe", recipeId: rc.id }); // 2x Suppe
addMeal({ date: "2099-01-03", title: "Pizza", recipeId: rp.id }); // bleibt geplant
reconcileFromMealPlan();
let items = loadShoppingItems();
ok(items.length === 3, "Neuberechnung legt 3 Rezept-Zeilen an (Karotten, Salz, Mehl)");
const kar = items.find((i) => i.key === "karotten");
ok(kar.origin === "recipe" && kar.id === "r:karotten", "deterministische Rezept-ID (r:<key>)");
ok(kar.store === "Markt", "Laden aus dem Rezept übernommen");
ok(kar.recipeRefs.find((r) => r.recipeName === "Suppe").count === 2, "2x Suppe gezählt");

const kt1 = loadShoppingItems().find((i) => i.key === "karotten").updatedAt;
reconcileFromMealPlan(); // idempotent
const kt2 = loadShoppingItems().find((i) => i.key === "karotten").updatedAt;
ok(kt1 === kt2, "zweite Neuberechnung ändert nichts (idempotent, kein Sync-Lärm)");

setBought("r:karotten", { deviceId: "A", name: "Anna" }, true);
reconcileFromMealPlan();
ok(isBought(loadShoppingItems().find((i) => i.key === "karotten")), "Kauf-Zustand überlebt die Neuberechnung");

addManualItem({ name: "Klopapier" });
reconcileFromMealPlan();
ok(!!loadShoppingItems().find((i) => i.key === "klopapier"), "manueller Eintrag überlebt die Neuberechnung");

// Nur die Suppe abbestellen (Pizza bleibt → Plan ist NICHT leer) → Suppe-Zeilen weg.
removeMeal(soup1.id);
removeMeal(soup2.id);
reconcileFromMealPlan();
items = loadShoppingItems();
ok(!items.find((i) => i.key === "salz" && !i.removed), "nicht mehr geplante, ungekaufte Rezept-Zeile fliegt raus (Grabstein)");
ok(!!items.find((i) => i.key === "karotten"), "gekaufte Rezept-Zeile bleibt als Historie");
ok(!!items.find((i) => i.key === "mehl"), "weiter geplante Rezept-Zeile (Pizza) bleibt");
ok(!!items.find((i) => i.key === "klopapier"), "manueller Eintrag bleibt");

// Schutz: leerer Plan (z.B. noch nicht abgeglichen) räumt NICHT ab.
for (const m of loadMealPlan()) removeMeal(m.id);
reconcileFromMealPlan();
ok(!!loadShoppingItems().find((i) => i.key === "mehl"), "leerer Plan wischt Rezept-Zeilen NICHT weg (Sync-Schutz)");

// ── groupByStore ─────────────────────────────────────────────────────────────
store.clear();
addManualItem({ name: "A", store: "Rewe" });
addManualItem({ name: "B" }); // egal-Fach
addManualItem({ name: "C", store: "Aldi" });
const groups = groupByStore(loadShoppingItems());
ok(groups.length === 3, "3 Laden-Gruppen");
ok(groups[0].store === "Aldi" && groups[1].store === "Rewe", "Läden alphabetisch sortiert");
ok(groups[2].store === "" && groups[2].items[0].name === "B", "egal-Fach (leerer Laden) zuletzt");

// ── Haushalts-Roster (kontakt-basiert, 11.19-Weg) ────────────────────────────
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
ok(!isHouseholdShared(), "frisch: mit niemandem geteilt");
addShoppingMember("devB", "Ben");
ok(activeMembers().some((m) => m.deviceId === "meDev"), "addShoppingMember nimmt mich selbst mit auf");
ok(activeMembers().some((m) => m.deviceId === "devB"), "Ben ist Mitglied");
ok(isHouseholdShared(), "jetzt geteilt (ein anderes Mitglied)");
ok(shoppingRecipientDevices().length === 1 && shoppingRecipientDevices()[0] === "devB", "Empfänger = Ben (ohne mich)");
addShoppingMember("meDev", "Ich"); // sich selbst hinzufügen ist ein No-Op
ok(activeMembers().filter((m) => m.deviceId === "meDev").length === 1, "sich selbst hinzufügen ist ein No-Op");
removeShoppingMember("devB");
ok(!activeMembers().some((m) => m.deviceId === "devB"), "Ben entfernt (nicht mehr aktiv)");
ok(loadShoppingMembers().find((m) => m.deviceId === "devB").removed === true, "Ben bleibt als Austritt-Grabstein");
ok(!isHouseholdShared(), "wieder mit niemandem geteilt");

// mergeShoppingMembers: Union + Pro-Gerät-LWW + Grabstein
const mr = mergeShoppingMembers(
  [{ deviceId: "x", name: "X", updatedAt: "2026-01-01T00:00:00Z" }],
  [
    { deviceId: "x", name: "X2", updatedAt: "2026-02-01T00:00:00Z" },
    { deviceId: "y", name: "Y", updatedAt: "2026-01-01T00:00:00Z" },
  ],
);
ok(mr.length === 2, "Roster-Union über zwei Geräte");
ok(mr.find((m) => m.deviceId === "x").name === "X2", "neuerer Roster-Eintrag gewinnt (LWW)");
const mr2 = mergeShoppingMembers(
  [{ deviceId: "z", name: "Z", updatedAt: "2026-02-01T00:00:00Z" }],
  [{ deviceId: "z", name: "Z", updatedAt: "2026-03-01T00:00:00Z", removed: true }],
);
ok(mr2.find((m) => m.deviceId === "z").removed === true, "neuerer Austritt-Grabstein setzt sich durch");

// ── Absender-/Mitglieds-Bindung fürs Empfangen ───────────────────────────────
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
addShoppingMember("devB", "Ben");
ok(isShoppingSenderMember("devB", []), "bekanntes Mitglied → true");
ok(!isShoppingSenderMember("devX", []), "Fremder ohne Roster → false");
const bootRoster = [
  { deviceId: "devNew", name: "Neu", updatedAt: "2026-01-01T00:00:00Z" },
  { deviceId: "meDev", name: "Ich", updatedAt: "2026-01-01T00:00:00Z" },
];
// 2944f #1: das Bootstrap-Bein ist eng — wer schon einen Haushalt hat, nimmt
// niemanden über einen mitgereisten Roster auf.
ok(
  !isShoppingSenderMember("devNew", bootRoster),
  "Bootstrap bei bestehendem Haushalt → false (nur eigenes Aufnehmen)",
);
removeShoppingMember("devB");
ok(!isShoppingSenderMember("devB", [
  { deviceId: "devB", name: "Ben", updatedAt: "2026-09-01T00:00:00Z" },
  { deviceId: "meDev", name: "Ich", updatedAt: "2026-09-01T00:00:00Z" },
]), "von mir entferntes Mitglied kommt über den Roster nicht zurück → false");
ok(
  isShoppingSenderMember("devNew", bootRoster),
  "Bootstrap ohne eigenen Haushalt: Sender UND ich im eingehenden Roster → true",
);
ok(
  !isShoppingSenderMember("devNew", [{ deviceId: "devNew", name: "Neu", updatedAt: "2026-01-01T00:00:00Z" }]),
  "Bootstrap ohne mich im eingehenden Roster → false",
);

// ── Empfang eines Haushalts-Pakets (Merge + Doppelkauf überlebt) ─────────────
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
const mine = addManualItem({ name: "Milch" });
setBought(mine.id, { deviceId: "meDev", name: "Ich" }, true); // ich habe gekauft
const payload = {
  items: [
    { id: mine.id, key: "milch", name: "Milch", origin: "manual", boughtBy: [{ deviceId: "devB", name: "Ben", at: "2026-05-01T00:00:00Z", bought: true }], updatedAt: "2026-05-01T00:00:00Z" },
    { id: "m:brot", key: "brot", name: "Brot", origin: "manual", boughtBy: [], updatedAt: "2026-05-01T00:00:00Z" },
  ],
  members: [
    { deviceId: "devB", name: "Ben", updatedAt: "2026-05-01T00:00:00Z" },
    { deviceId: "meDev", name: "Ich", updatedAt: "2026-05-01T00:00:00Z" },
  ],
};
ok(applyReceivedShoppingList(payload, "devB") === true, "Empfang: Änderung übernommen");
ok(isDoubleBuy(loadShoppingItems().find((i) => i.id === mine.id)), "Empfang: ich + Ben → Doppelkauf überlebt den Merge");
ok(!!loadShoppingItems().find((i) => i.key === "brot" && !i.removed), "Empfang: neuer Eintrag (Brot) übernommen");
ok(activeMembers().some((m) => m.deviceId === "devB"), "Empfang: Roster (Ben) übernommen");
// Eingehender Grabstein (neuer) entfernt Brot aus der Sicht
applyReceivedShoppingList({ items: [{ id: "m:brot", key: "brot", name: "Brot", origin: "manual", boughtBy: [], updatedAt: "2999-01-01T00:00:00Z", removed: true }], members: [] }, "devB");
ok(!loadShoppingItems().find((i) => i.key === "brot" && !i.removed), "Empfang: Grabstein (neuer) entfernt Brot aus der Sicht");

const snap = buildShoppingPayload();
ok(Array.isArray(snap.items) && Array.isArray(snap.members), "buildShoppingPayload: Einträge + Roster");

// Fanout-Event-Vertrag: announce feuert mit payload + recipientDeviceIds
let firedSL = null;
addEventListener("aregoland-send-shopping-list", (e) => { firedSL = e.detail; });
announceShoppingList();
ok(firedSL && Array.isArray(firedSL.recipientDeviceIds) && firedSL.recipientDeviceIds[0] === "devB", "announce feuert mit recipientDeviceIds");
ok(firedSL && firedSL.payload && Array.isArray(firedSL.payload.items), "announce trägt die ganze Liste (payload)");
ok(firedSL && firedSL.silent !== true, "announce aus einer Handlung weckt (nicht still, 3313)");

// ── Empfang: Rezept-Zeile übernimmt Änderung/Wieder-Aufnahme des Eigentümers (B1) ──
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
const rosterB = [
  { deviceId: "devB", name: "Ben", updatedAt: "2026-05-01T00:00:00Z" },
  { deviceId: "meDev", name: "Ich", updatedAt: "2026-05-01T00:00:00Z" },
];
applyReceivedShoppingList({ items: [{ id: "r:zwiebeln", key: "zwiebeln", name: "Zwiebeln", store: "Aldi", amount: "1 kg", origin: "recipe", projectedBy: "devB", recipeRefs: [{ recipeName: "Suppe", count: 1 }], boughtBy: [], updatedAt: "2026-05-01T00:00:00Z" }], members: rosterB }, "devB");
ok(loadShoppingItems().find((i) => i.id === "r:zwiebeln")?.store === "Aldi", "Empfang: fremde Rezept-Zeile übernommen");
// Eigentümer ändert Laden/Menge + Zähler (neuer updatedAt):
applyReceivedShoppingList({ items: [{ id: "r:zwiebeln", key: "zwiebeln", name: "Zwiebeln", store: "Rewe", amount: "2 kg", origin: "recipe", projectedBy: "devB", recipeRefs: [{ recipeName: "Suppe", count: 3 }], boughtBy: [], updatedAt: "2026-06-01T00:00:00Z" }], members: [] }, "devB");
const zr = loadShoppingItems().find((i) => i.id === "r:zwiebeln");
ok(zr.store === "Rewe" && zr.amount === "2 kg" && zr.recipeRefs[0].count === 3, "Empfang: Änderung des Eigentümers (Laden/Menge/Zähler) übernommen (B1a)");
// Eigentümer löscht → dann wieder auf (un-remove, jeweils neuer updatedAt):
applyReceivedShoppingList({ items: [{ id: "r:zwiebeln", key: "zwiebeln", name: "Zwiebeln", origin: "recipe", projectedBy: "devB", boughtBy: [], updatedAt: "2026-07-01T00:00:00Z", removed: true }], members: [] }, "devB");
ok(!loadShoppingItems().find((i) => i.id === "r:zwiebeln" && !i.removed), "Empfang: Grabstein des Eigentümers entfernt die Zeile");
applyReceivedShoppingList({ items: [{ id: "r:zwiebeln", key: "zwiebeln", name: "Zwiebeln", store: "Rewe", origin: "recipe", projectedBy: "devB", recipeRefs: [{ recipeName: "Suppe", count: 1 }], boughtBy: [], updatedAt: "2026-08-01T00:00:00Z" }], members: [] }, "devB");
ok(!!loadShoppingItems().find((i) => i.id === "r:zwiebeln" && !i.removed), "Empfang: Wieder-Aufnahme durch den Eigentümer macht die Zeile wieder sichtbar (B1b)");

// ── Neuberechnung adoptiert eine benötigte, fremd-grabsteinte Zeile (B2/B4) ──
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
const rz = addRecipe({ name: "Zwiebelsuppe", ingredients: [{ id: "z1", name: "Zwiebeln" }] });
addMeal({ date: "2099-03-01", title: "Zwiebelsuppe", recipeId: rz.id });
// Fremde, bereits GRABSTEINTE Zeile derselben Zutat (Eigentümer devB braucht sie nicht mehr):
applyReceivedShoppingList({ items: [{ id: "r:zwiebeln", key: "zwiebeln", name: "Zwiebeln", origin: "recipe", projectedBy: "devB", boughtBy: [], updatedAt: "2026-01-01T00:00:00Z", removed: true }], members: [{ deviceId: "devB", name: "Ben", updatedAt: "2026-01-01T00:00:00Z" }, { deviceId: "meDev", name: "Ich", updatedAt: "2026-01-01T00:00:00Z" }] }, "devB");
ok(!loadShoppingItems().find((i) => i.id === "r:zwiebeln" && !i.removed), "vor Neuberechnung: fremd-grabsteinte Zeile ist weg");
firedSL = null;
reconcileFromMealPlan();
const zAdopt = loadShoppingItems().find((i) => i.id === "r:zwiebeln");
// 3313: the reconcile runs at app start and at midnight — it delivers, but
// nobody's phone is woken for what nobody just did.
ok(firedSL && firedSL.silent === true, "Neuberechnung verteilt die Liste STILL — kein Weck-Ruf (3313)");
ok(zAdopt && !zAdopt.removed && zAdopt.projectedBy === "meDev", "Neuberechnung adoptiert die benötigte Zutat (wiederbelebt + Eigentum übernommen)");

// ── Dauerhaftes Entfernen: Grabstein wird nicht per Paket wiederbelebt ──
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "meDev", displayName: "Ich" }));
addShoppingMember("devC", "Cara");
removeShoppingMember("devC");
ok(!activeMembers().some((m) => m.deviceId === "devC"), "Cara entfernt");
// Cara announced sich mit NEUEREM Zeitstempel aktiv zurück:
applyReceivedShoppingList({ items: [], members: [{ deviceId: "devC", name: "Cara", updatedAt: "2999-01-01T00:00:00Z" }, { deviceId: "meDev", name: "Ich", updatedAt: "2026-01-01T00:00:00Z" }] }, "devC");
ok(!activeMembers().some((m) => m.deviceId === "devC"), "entferntes Mitglied wird durch ein Paket NICHT wiederbelebt (dauerhaftes Entfernen)");
addShoppingMember("devC", "Cara"); // lokales erneutes Aufnehmen reaktiviert
ok(activeMembers().some((m) => m.deviceId === "devC"), "lokales erneutes Aufnehmen reaktiviert das Mitglied");

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
