// How many grey placeholder rows (list-shape.ts, card 0 App Module 0.1.116, 4433ae).
// Holds: as many as last time, at most one visible height; first open a full height; never 0.
// Lauf:  npx tsx tests/list-shape.smoke.mjs
import { placeholderCount } from "../src/app/lib/list-shape.ts";
let failed = 0;
const ok = (c, l) => { if (!c) { failed++; console.error(`✗ ${l}`); } else console.log(`✓ ${l}`); };
ok(placeholderCount(3, 9) === 3, "three people last time: three grey rows");
ok(placeholderCount(40, 9) === 9, "more than fits: one visible height");
ok(placeholderCount(null, 9) === 9, "first open: a full visible height");
ok(placeholderCount(0, 9) === 1, "an empty list last time: still one row, never none");
ok(placeholderCount(5, 0.4) === 1, "a tiny view: one row");
if (failed) process.exit(1);
console.log("list-shape: all green");
