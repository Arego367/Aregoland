// 2702ag / 3006a — the „Wünsche" feature switch is OFF for every house that
// never chose it, also for houses whose stored record is older than the key.
//
// `ALL_FEATURES_ON` is the fill-up for houses from before a feature key existed
// (loadSpaces, the house-sync receive path). Had it carried `wishes: true`,
// every old house would have opened a wish forum overnight. The switch is
// opt-in and its tile is gated at FSK 12 (client-only, display not protection).
//
// HOLDS (real module, src/app/lib/spaces-domain.ts + fsk-catalog.ts):
//   W1  ALL_FEATURES_ON and ALL_FEATURES_OFF both carry wishes: false
//   W2  normalizeFeatures fills a missing key with false over ALL_FEATURES_ON,
//       while the other old keys still fill up with true
//   W3  an explicit choice survives normalisation (true stays true, false stays false)
//   W4  loadSpaces: a stored house without `features`, or with a features
//       record from before the key, reads wishes: false; a house that chose it reads true
//   W5  no template starts with Wünsche on
//   W6  the feature carries FSK 12 and is client-only
//
// Run:  npx tsx tests/space-wishes-feature-default.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });

const { ALL_FEATURES_ON, ALL_FEATURES_OFF, normalizeFeatures, loadSpaces, TEMPLATES } = await import("../src/app/lib/spaces-domain.ts");
const { FSK_REQUIRED, FSK_CLIENT_ONLY } = await import("../src/app/lib/fsk-catalog.ts");

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// W1
ok(ALL_FEATURES_ON.wishes === false, "W1a ALL_FEATURES_ON carries wishes: false");
ok(ALL_FEATURES_OFF.wishes === false, "W1b ALL_FEATURES_OFF carries wishes: false");

// W2 — a record from before the key (all ten old keys, no `wishes`).
const legacy = { channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
  absence: true, customRoles: true, fsk: true, publicVisibility: true };
const filled = normalizeFeatures(legacy, ALL_FEATURES_ON);
ok(filled.wishes === false, "W2a an old features record without the key reads wishes: false");
const empty = normalizeFeatures(undefined, ALL_FEATURES_ON);
ok(empty.wishes === false && empty.rooms === true && empty.channels === true,
  "W2b no record at all: old keys fill up with true, wishes stays false");

// W3
ok(normalizeFeatures({ ...legacy, wishes: true }, ALL_FEATURES_ON).wishes === true, "W3a a house that chose Wünsche keeps it");
ok(normalizeFeatures({ wishes: false }, { ...ALL_FEATURES_ON, wishes: true }).wishes === false, "W3b an explicit off is not overwritten by the fallback");

// W4 — the storage round.
const house = (id, extra) => ({
  id, name: id, description: "", template: "community", color: "c", founderId: "f".repeat(24),
  members: [], posts: [], channels: [], rooms: [], customRoles: [], tags: [],
  createdAt: "2026-01-01T00:00:00.000Z", visibility: "private", fsk: 18, ...extra,
});
store.set("aregoland_spaces", JSON.stringify([
  house("no-features"),
  house("old-features", { features: legacy }),
  house("chose-wishes", { features: { ...legacy, wishes: true } }),
]));
const loaded = loadSpaces();
const byId = (id) => loaded.find((s) => s.id === id);
ok(byId("no-features")?.features?.wishes === false && byId("no-features")?.features?.rooms === true,
  "W4a stored house without features: wishes false, rooms still on");
ok(byId("old-features")?.features?.wishes === false, "W4b stored house with a pre-key features record: wishes false");
ok(byId("chose-wishes")?.features?.wishes === true, "W4c stored house that switched it on: wishes true");

// W5
ok(TEMPLATES.length > 0 && TEMPLATES.every((tpl) => tpl.defaultFeatures.wishes === false), "W5 no template starts with Wünsche on");

// W6
ok(FSK_REQUIRED["space-feature:wishes"] === 12, "W6a the Wünsche feature needs FSK 12");
ok(FSK_CLIENT_ONLY.has("space-feature:wishes"), "W6b and is client-only (the server brokers nothing for it)");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
