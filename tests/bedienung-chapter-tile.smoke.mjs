// 597ad — every module chapter of the manual follows its own tile's level.
//
// The manual is surface too (1057k): a chapter of a module is only readable
// where the module's tile is. mayReadBedienung (fsk-catalog.ts) maps the
// leading chapter number to the tile feature (BEDIENUNG_MODUL_MERKMAL); a
// number without a row is free. The Tresor chapter („13 Tresor Bedienung.md")
// came without its row — free whatever level the Tresor tile would get.
//
// DRIVEN: the real mayReadBedienung is cut out and run with the real map;
// hasFskFor is a stand-in that records the feature it is asked for and answers
// from a level table the test sets.
//
// HOLDS:
//   B1  „13 Tresor Bedienung.md" asks tile:passwords
//   B2  the chapter follows that tile: raised above the account, it is hidden
//   B3  every dashboard tile has its chapter row (tile:<id> for each id of
//       DASHBOARD_TILE_DEFAULT_ORDER) — a new tile cannot come without one
//   B4  chapters outside the modules (0, 2, 3, no number) stay free
//
// Run:  npx tsx tests/bedienung-chapter-tile.smoke.mjs

import { cut, drive, topConst } from "./harness/source-reader.mjs";

const FSK = "src/app/lib/fsk-catalog.ts";
let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};

const map = topConst(FSK, "BEDIENUNG_MODUL_MERKMAL");
const tiles = topConst("src/app/lib/dashboard-tiles.ts", "DASHBOARD_TILE_DEFAULT_ORDER");
const fn = cut(FSK, "mayReadBedienung");
ok(!!fn.node && map && Array.isArray(tiles), "stage: mayReadBedienung, the chapter map and the tile order are read");

const asked = [];
let table = {};
let level = 0;
const mayRead = drive(fn.text, {
  BEDIENUNG_MODUL_MERKMAL: map,
  hasFskFor: (f) => { asked.push(f); return level >= (Object.hasOwn(table, f) ? table[f] : 18); },
}, { strict: true, name: FSK }).value;

// B1
asked.length = 0;
table = { "tile:passwords": 0 };
level = 0;
ok(mayRead("13 Tresor Bedienung.md") === true && asked.join() === "tile:passwords",
  "B1 the Tresor chapter asks tile:passwords");

// B2
table = { "tile:passwords": 16 };
level = 12;
ok(mayRead("13 Tresor Bedienung.md") === false, "B2 below a raised Tresor level the chapter is hidden");
level = 16;
ok(mayRead("13 Tresor Bedienung.md") === true, "B2 at that level it is readable");

// B3
const rows = new Set(Object.values(map));
const missing = tiles.filter((id) => !rows.has(`tile:${id}`));
ok(missing.length === 0, `B3 every dashboard tile has its chapter row${missing.length ? ` (missing: ${missing.join(", ")})` : ""}`);

// B4
asked.length = 0;
level = 0;
const free = ["0 Übersicht Bedienung.md", "2 Mein Konto Bedienung.md", "3 Dashboard Bedienung.md", "Videos.md"];
ok(free.every((f) => mayRead(f) === true) && asked.length === 0, "B4 chapters outside the modules stay free");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nbedienung-chapter-tile: all checks passed");
