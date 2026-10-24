// 597ad — every module chapter of the manual follows its own tile's level.
//
// The manual is surface too (1057k): a chapter of a module is only readable
// where the module's tile is. mayReadBedienung (fsk-catalog.ts) maps the
// leading chapter number to the tile feature (BEDIENUNG_MODUL_MERKMAL); a
// number without a row is free. The Tresor chapter („13 Tresor Bedienung.md")
// came without its row — free whatever level the Tresor tile would get.
//
// DRIVEN (3642bf): the gate runs in the core (card 0, `fsk.rs`). The chapter
// map is read from the core's catalogue, and the real mayReadBedienung is
// driven at the account levels the test stores — the stand-in table of
// hasFskFor from before is gone with the TS map. Since 3642q the tile order
// is card 3's table in the core too.
//
// HOLDS:
//   B1  „13 Tresor Bedienung.md" maps to tile:passwords
//   B2  a chapter follows its tile: Entdecken (tile:discover, 18) is hidden
//       below 18 and readable at 18; every chapter's readability equals its
//       tile's gate at every level
//   B3  every dashboard tile has its chapter row (tile:<id> for each id of
//       DASHBOARD_TILE_DEFAULT_ORDER) — a new tile cannot come without one
//   B4  chapters outside the modules (0, 2, 3, no number) stay free
//
// Run:  npx tsx tests/bedienung-chapter-tile.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };

const { mayReadBedienung, hasFskFor } = await import("../src/app/lib/fsk-catalog.ts");
const { queryCard, CoreCard } = await import("../src/app/lib/core/app-core.ts");
let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};

const map = queryCard(CoreCard.App, { fsk: { q: "catalogue" } }).bedienung;
// 3642q: the tile order is the core's table (card 3, `tiles.rs`), read from there.
const tiles = queryCard(CoreCard.Dashboard, { tiles: { q: "tables" } }).defaultOrder;
ok(map && Object.keys(map).length > 0 && Array.isArray(tiles), "stage: the chapter map and the tile order are read");
const atLevel = (level) => store.set("aregoland_fsk", JSON.stringify({ level, verified: level > 0 }));

// B1
ok(map["13"] === "tile:passwords", "B1 the Tresor chapter maps to tile:passwords");

// B2
atLevel(16);
ok(mayReadBedienung("8 Entdecken.md") === false, "B2 below 18 the Entdecken chapter is hidden");
atLevel(18);
ok(mayReadBedienung("8 Entdecken.md") === true, "B2 at 18 it is readable");
let follows = true;
for (const level of [0, 6, 12, 16, 18]) {
  atLevel(level);
  for (const [n, feature] of Object.entries(map)) {
    if (mayReadBedienung(`${n} Kapitel.md`) !== hasFskFor(feature)) follows = false;
  }
}
ok(follows, "B2 every chapter follows its tile's gate at every level");

// B3
const rows = new Set(Object.values(map));
const missing = tiles.filter((id) => !rows.has(`tile:${id}`));
ok(missing.length === 0, `B3 every dashboard tile has its chapter row${missing.length ? ` (missing: ${missing.join(", ")})` : ""}`);

// B4
atLevel(0);
const free = ["0 Übersicht Bedienung.md", "2 Mein Konto Bedienung.md", "3 Dashboard Bedienung.md", "Videos.md"];
ok(free.every((f) => mayReadBedienung(f) === true), "B4 chapters outside the modules stay free");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nbedienung-chapter-tile: all checks passed");
