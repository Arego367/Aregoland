// Smoke-Test für die Kreis-Zuordnung (src/app/lib/contact-categories.ts).
//
// Abgesichert wird der Chokepoint der Kontakt-Kategorien (Familie/Freunde):
//
//   • Schreibseite: setContactCategories schreibt Record + LWW-Stempel,
//     ensureContactCategory ist additiv/idempotent, removeContactCategories(Local)
//     räumt Record UND Stempel.
//   • Empfangsseite (applyIncomingContactCategories, LWW):
//     – Backfill: frisches Gerät übernimmt auch einen UNGESTEMPELTEN Fern-Stand.
//     – Bestands-Patt: lokal wie fern ohne Stempel → verwerfen (kein Ping-Pong).
//     – Frischerer Fern-Stand gewinnt, älterer/gleicher verliert.
//     – Kaputte Einträge (ohne deviceId / categories kein Array) → verworfen.
//
// Läuft als:  npx tsx tests/contact-categories.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const {
  setContactCategories,
  ensureContactCategory,
  getContactCategories,
  loadContactCategories,
  removeContactCategories,
  removeContactCategoriesLocal,
  applyIncomingContactCategories,
} = await import("../src/app/lib/contact-categories.ts");

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const CATS = "aregoland_contact_categories";
const STAMPS = "aregoland_contact_categories_at";
const stampsOf = () => JSON.parse(localStorage.getItem(STAMPS) ?? "{}");

// ── Schreibseite ──────────────────────────────────────────────────────────────
console.log("── Schreibseite (Chokepoint) ──");
store.clear();

setContactCategories("dev-a", ["family"]);
expect("setContactCategories schreibt Record", getContactCategories("dev-a"), ["family"]);
expect("setContactCategories stempelt", typeof stampsOf()["dev-a"], "string");

ensureContactCategory("dev-a", "family");
expect("ensureContactCategory ist idempotent", getContactCategories("dev-a"), ["family"]);
ensureContactCategory("dev-a", "friends");
expect("ensureContactCategory ist additiv", getContactCategories("dev-a"), ["family", "friends"]);

setContactCategories("dev-a", []);
expect("explizit leerer Eintrag bleibt [] (kein Default-Rückfall)", loadContactCategories()["dev-a"], []);

removeContactCategories("dev-a");
expect("removeContactCategories räumt Record", "dev-a" in loadContactCategories(), false);
expect("removeContactCategories räumt Stempel", "dev-a" in stampsOf(), false);

setContactCategories("dev-b", ["friends"]);
removeContactCategoriesLocal("dev-b");
expect("removeContactCategoriesLocal räumt Record + Stempel", ["dev-b" in loadContactCategories(), "dev-b" in stampsOf()], [false, false]);

// ── Empfangsseite (LWW) ───────────────────────────────────────────────────────
console.log("── Empfangsseite (LWW) ──");
store.clear();

// Backfill: frisches Gerät, Fern-Stand OHNE Stempel → übernehmen.
expect(
  "Backfill: ungestempelter Fern-Stand auf leerem Gerät wird übernommen",
  applyIncomingContactCategories({ deviceId: "dev-c", categories: ["family"], updatedAt: "" }),
  true,
);
expect("… und steht im Record", getContactCategories("dev-c"), ["family"]);

// Bestands-Patt: lokal ohne Stempel, fern ohne Stempel → verwerfen.
expect(
  "Patt: beidseitig ungestempelt → verworfen",
  applyIncomingContactCategories({ deviceId: "dev-c", categories: ["friends"], updatedAt: "" }),
  false,
);
expect("… lokaler Stand bleibt", getContactCategories("dev-c"), ["family"]);

// Gestempelter Fern-Stand schlägt ungestempelten Bestand.
expect(
  "gestempelter Fern-Stand schlägt ungestempelten Bestand",
  applyIncomingContactCategories({ deviceId: "dev-c", categories: ["friends"], updatedAt: "2026-07-01T10:00:00.000Z" }),
  true,
);
expect("… Record aktualisiert", getContactCategories("dev-c"), ["friends"]);
expect("… Stempel übernommen", stampsOf()["dev-c"], "2026-07-01T10:00:00.000Z");

// Älterer Fern-Stand verliert gegen frischen lokalen Stempel.
expect(
  "älterer Fern-Stand wird verworfen",
  applyIncomingContactCategories({ deviceId: "dev-c", categories: ["family"], updatedAt: "2026-06-01T10:00:00.000Z" }),
  false,
);
expect("… lokaler Stand bleibt", getContactCategories("dev-c"), ["friends"]);

// Gleicher Zeitstempel → verwerfen (>= gewinnt lokal, kein Flackern).
expect(
  "gleicher Zeitstempel → verworfen",
  applyIncomingContactCategories({ deviceId: "dev-c", categories: ["family"], updatedAt: "2026-07-01T10:00:00.000Z" }),
  false,
);

// Frischerer Fern-Stand gewinnt — auch ein leeres Array (aus Kreisen genommen).
expect(
  "frischerer Fern-Stand (leer = aus Kreisen genommen) gewinnt",
  applyIncomingContactCategories({ deviceId: "dev-c", categories: [], updatedAt: "2026-07-02T10:00:00.000Z" }),
  true,
);
expect("… Record ist explizit leer", loadContactCategories()["dev-c"], []);

// Kaputte Einträge werden verworfen.
expect("ohne deviceId → verworfen", applyIncomingContactCategories({ categories: ["family"], updatedAt: "2026-07-03T10:00:00.000Z" }), false);
expect("categories kein Array → verworfen", applyIncomingContactCategories({ deviceId: "dev-d", categories: "family", updatedAt: "2026-07-03T10:00:00.000Z" }), false);
expect("Nicht-String-Kategorien werden gefiltert", (() => {
  applyIncomingContactCategories({ deviceId: "dev-e", categories: ["family", 7, ""], updatedAt: "2026-07-03T10:00:00.000Z" });
  return getContactCategories("dev-e");
})(), ["family"]);

if (failed) {
  console.error("\nX es gibt fehlgeschlagene Checks");
  process.exit(1);
}
console.log("\n✓ alle Checks bestanden");
