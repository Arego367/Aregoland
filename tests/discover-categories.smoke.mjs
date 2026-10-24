// 385j — Entdecken shows the categories this device chose, in its order.
//
//   A) parseDiscoverCategoryPrefs: nothing stored → the six in default order,
//      Politik last, all visible.
//   B) A stored list keeps order and visibility; unknown and repeated ids drop
//      out, a category missing from the save is appended at the end, visible.
//   C) Broken JSON or a non-list falls back to the default.
//   D) isDefaultDiscoverCategoryPrefs: true only for the untouched list.
//
// Läuft als:  npx tsx tests/discover-categories.smoke.mjs

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(t) { this.type = t; } };

// 3642by: card 8 lives in the core's cards module (card 0.134.5), which the
// app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const {
  parseDiscoverCategoryPrefs,
  isDefaultDiscoverCategoryPrefs,
  DISCOVER_CATEGORY_DEFAULT_ORDER,
} = await import("../src/app/lib/discover-categories.ts");

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failed++;
};
const ids = (prefs) => prefs.map((p) => p.id).join(",");

// A
const def = parseDiscoverCategoryPrefs(null);
check("A1 six categories", def.length === 6);
check("A2 default order, Politik last", ids(def) === "dating,friends,travel,events,networking,politik");
check("A3 all visible", def.every((p) => p.visible));

// B
const stored = JSON.stringify([
  { id: "politik", visible: true },
  { id: "dating", visible: false },
  { id: "nope", visible: true },
  { id: "dating", visible: true },
  { id: "travel", visible: true },
  { id: "events", visible: false },
  { id: "networking", visible: true },
]);
const b = parseDiscoverCategoryPrefs(stored);
check("B1 stored order kept, unknown + repeated dropped, missing appended", ids(b) === "politik,dating,travel,events,networking,friends");
check("B2 visibility kept (first entry wins)", b.find((p) => p.id === "dating").visible === false && b.find((p) => p.id === "events").visible === false);
check("B3 appended category is visible", b.find((p) => p.id === "friends").visible === true);
const allOff = parseDiscoverCategoryPrefs(JSON.stringify(DISCOVER_CATEGORY_DEFAULT_ORDER.map((id) => ({ id, visible: false }))));
check("B4 all off stays all off", allOff.length === 6 && allOff.every((p) => !p.visible));

// C
check("C1 broken JSON → default", ids(parseDiscoverCategoryPrefs("{")) === ids(def));
check("C2 non-list → default", ids(parseDiscoverCategoryPrefs('{"id":"dating"}')) === ids(def));

// D
check("D1 default is default", isDefaultDiscoverCategoryPrefs(def) === true);
check("D2 moved is not default", isDefaultDiscoverCategoryPrefs(b) === false);
check("D3 one hidden is not default", isDefaultDiscoverCategoryPrefs(def.map((p, i) => (i === 5 ? { ...p, visible: false } : p))) === false);

console.log(failed ? `\n${failed} FAIL` : "\nalle ok");
process.exit(failed ? 1 : 0);
