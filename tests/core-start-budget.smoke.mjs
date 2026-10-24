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
//
// Runs as:  npx tsx tests/core-start-budget.smoke.mjs
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkCoreWasm, CORE_START_MODULE_BUDGET } from "../scripts/check-core-wasm.mjs";

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  XX  ${m}`); } };

ok(checkCoreWasm().length === 0, "B1 the committed core matches its manifest and is within the budget");

function folderWith(size) {
  const dir = mkdtempSync(path.join(process.env.KZ_SCRATCH ?? os.tmpdir(), "core-budget-"));
  const bytes = Buffer.alloc(size, 7);
  writeFileSync(path.join(dir, "aregoland_core_bg.wasm"), bytes);
  writeFileSync(path.join(dir, "MANIFEST.json"), JSON.stringify({ files: { "aregoland_core_bg.wasm": createHash("sha256").update(bytes).digest("hex") } }));
  return dir;
}
const over = folderWith(CORE_START_MODULE_BUDGET + 1);
const findings = checkCoreWasm(over);
ok(findings.length === 1 && findings[0].includes(String(CORE_START_MODULE_BUDGET)), "B2 one byte over the budget stops the build and names the budget");
rmSync(over, { recursive: true, force: true });
const at = folderWith(CORE_START_MODULE_BUDGET);
ok(checkCoreWasm(at).length === 0, "B3 at the budget nothing is found");
rmSync(at, { recursive: true, force: true });

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncore-start-budget: all checks passed");
