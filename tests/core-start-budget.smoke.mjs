// 3642bu — the core's start module has a size wall (card 0.134.5).
//
// The start load must not grow with the module cards still to come (CEO
// 3642bu). `scripts/check-core-wasm.mjs` (run by `pnpm build`) stops the build
// when `aregoland_core_bg.wasm` passes its measured size plus the stated
// margin. Driven here on a scratch folder with a manifest that matches, so
// only the size decides.
//
// HOLDS:
//   B1  the committed core is within the budget
//   B2  a module one byte over the budget is a finding that names the budget
//   B3  a module at the budget is none
//   B4  the cards module one byte over ITS budget is a finding (3642bz)
//   B5  at its budget none
//   B6  the test module one byte over ITS budget is a finding (3642bl)
//   B7  at its budget none
//   B8  the MLS module one byte over ITS budget is a finding (3901n)
//   B9  at its budget none
//
// Runs as:  npx tsx tests/core-start-budget.smoke.mjs
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkCoreWasm, CORE_CARDS_MODULE_BUDGET, CORE_MLS_MODULE_BUDGET, CORE_START_MODULE_BUDGET, CORE_TESTMODE_MODULE_BUDGET } from "../scripts/check-core-wasm.mjs";

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  XX  ${m}`); } };

ok(checkCoreWasm().length === 0, "B1 the committed core matches its manifest and is within the budget");

function folderWith(size, name = "aregoland_core_bg.wasm") {
  const dir = mkdtempSync(path.join(process.env.KZ_SCRATCH ?? os.tmpdir(), "core-budget-"));
  const bytes = Buffer.alloc(size, 7);
  writeFileSync(path.join(dir, name), bytes);
  writeFileSync(path.join(dir, "MANIFEST.json"), JSON.stringify({ files: { [name]: createHash("sha256").update(bytes).digest("hex") } }));
  return dir;
}
const over = folderWith(CORE_START_MODULE_BUDGET + 1);
const findings = checkCoreWasm(over);
ok(findings.length === 1 && findings[0].includes(String(CORE_START_MODULE_BUDGET)), "B2 one byte over the budget stops the build and names the budget");
rmSync(over, { recursive: true, force: true });
const at = folderWith(CORE_START_MODULE_BUDGET);
ok(checkCoreWasm(at).length === 0, "B3 at the budget nothing is found");
rmSync(at, { recursive: true, force: true });

// 3642bz condition 4: the cards module has its own number.
const cardsOver = folderWith(CORE_CARDS_MODULE_BUDGET + 1, "aregoland_cards_bg.wasm");
const cf = checkCoreWasm(cardsOver);
ok(cf.length === 1 && cf[0].includes(String(CORE_CARDS_MODULE_BUDGET)), "B4 the cards module one byte over its budget stops the build");
rmSync(cardsOver, { recursive: true, force: true });
const cardsAt = folderWith(CORE_CARDS_MODULE_BUDGET, "aregoland_cards_bg.wasm");
ok(checkCoreWasm(cardsAt).length === 0, "B5 at its budget nothing is found");
rmSync(cardsAt, { recursive: true, force: true });

// 3642bl: the test module (card 0.130) has its own number too.
const testOver = folderWith(CORE_TESTMODE_MODULE_BUDGET + 1, "aregoland_testmode_bg.wasm");
const tf = checkCoreWasm(testOver);
ok(tf.length === 1 && tf[0].includes(String(CORE_TESTMODE_MODULE_BUDGET)), "B6 the test module one byte over its budget stops the build");
rmSync(testOver, { recursive: true, force: true });
const testAt = folderWith(CORE_TESTMODE_MODULE_BUDGET, "aregoland_testmode_bg.wasm");
ok(checkCoreWasm(testAt).length === 0, "B7 at its budget nothing is found");
rmSync(testAt, { recursive: true, force: true });

// 3901n: the MLS module (card 0.134.5) has its own number as well.
const mlsOver = folderWith(CORE_MLS_MODULE_BUDGET + 1, "aregoland_mls_bg.wasm");
const mf = checkCoreWasm(mlsOver);
ok(mf.length === 1 && mf[0].includes(String(CORE_MLS_MODULE_BUDGET)), "B8 the MLS module one byte over its budget stops the build");
rmSync(mlsOver, { recursive: true, force: true });
const mlsAt = folderWith(CORE_MLS_MODULE_BUDGET, "aregoland_mls_bg.wasm");
ok(checkCoreWasm(mlsAt).length === 0, "B9 at its budget nothing is found");
rmSync(mlsAt, { recursive: true, force: true });

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncore-start-budget: all checks passed");
