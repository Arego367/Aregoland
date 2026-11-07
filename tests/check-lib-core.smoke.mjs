// 3998 — the lib-beside-the-core guard (scripts/check-lib-core.mjs; card 0
// App Module.md 0.134.7). Holds from outside what the guard refuses, on cases
// it does not carry: a new file neither on the core nor on the ledger (N), a
// row whose file is gone (S) or is on the core now (C), a bad row (R), and the
// LOGIC/MIXED count that may neither grow nor shrink without the number (L);
// which imports count as the core; and that the real run over src/ is green.
//
// Runs as:  npx tsx tests/check-lib-core.smoke.mjs

import { spawnSync } from "node:child_process";

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const { importsCore, judge, parseLedger } = await import("../scripts/check-lib-core.mjs");

ok(importsCore(`import { readCard } from "@/app/lib/core/app-core";`), "an import of lib/core/ is the core");
ok(importsCore(`const m = await import('./day-core');`), "a dynamic import of a -core module is the core");
ok(importsCore(`import { x } from "../notif-core.ts";`), "a -core module with its extension is the core");
ok(!importsCore(`import { invoke } from "@tauri-apps/api/core";`), "a package named …/core is not the core");
ok(!importsCore(`import { a } from "./core-ish"; import { b } from "./scores";`), "names that only look alike are not the core");
ok(!importsCore(`// see lib/core/app-core.ts\nexport const a = 1;`), "a comment naming the core is not an import");

const forms = (files, ledger, max) => {
  const src = Object.fromEntries(files);
  return judge(Object.keys(src), (f) => src[f], parseLedger(ledger), max).found.map((f) => f.form).sort().join(",");
};
const row = (f, c, reason = "platform: a long enough reason") => `${f}\t${c}\t0\t${reason}`;
const glue = ["src/app/lib/a.ts", "export const a = () => fetch('/x');"];
const onCore = ["src/app/lib/b.ts", `import { actCard } from "@/app/lib/core/app-core";`];
const logic = ["src/app/lib/c.ts", "export const merge = (a, b) => a.t > b.t ? a : b;"];

ok(forms([glue, onCore], row("src/app/lib/a.ts", "GLUE"), 0) === "", "a ledgered glue file and a core file pass");
ok(forms([glue, onCore, logic], row("src/app/lib/a.ts", "GLUE"), 0) === "N", "N: a new file off the core and off the ledger");
ok(forms([glue], `${row("src/app/lib/a.ts", "GLUE")}\n${row("src/app/lib/gone.ts", "VIEW")}`, 0) === "S", "S: a row whose file is gone");
ok(forms([glue, onCore], `${row("src/app/lib/a.ts", "GLUE")}\n${row("src/app/lib/b.ts", "ADAPTER")}`, 0) === "C", "C: a row whose file is on the core now");
ok(forms([glue], row("src/app/lib/a.ts", "PLATFORM"), 0) === "R", "R: an unknown class");
ok(forms([glue], row("src/app/lib/a.ts", "GLUE", "short"), 0) === "R", "R: a reason too short");
ok(forms([glue], `${row("src/app/lib/a.ts", "GLUE")}\n${row("src/app/lib/a.ts", "GLUE")}`, 0) === "R", "R: a row twice");
ok(forms([glue, logic], `${row("src/app/lib/a.ts", "GLUE")}\n${row("src/app/lib/c.ts", "LOGIC", "to move: newer wins merge")}`, 1) === "",
  "a LOGIC row at exactly the number passes");
ok(forms([glue, logic], `${row("src/app/lib/a.ts", "GLUE")}\n${row("src/app/lib/c.ts", "MIXED", "to move: newer wins merge")}`, 0) === "L",
  "L: one LOGIC/MIXED row more than the number");
ok(forms([glue, logic], `${row("src/app/lib/a.ts", "GLUE")}\n${row("src/app/lib/c.ts", "GLUE")}`, 1) === "L",
  "L: a row fewer without lowering the number");
ok(forms([glue], `# a comment\n\n${row("src/app/lib/a.ts", "GLUE")}`, 0) === "", "comments and blank lines are no rows");

const run = spawnSync(process.execPath, ["scripts/check-lib-core.mjs"], { encoding: "utf8" });
ok(run.status === 0, `the real run over src/ is green${run.status ? ": " + (run.stderr || run.stdout).slice(0, 300) : ""}`);

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ncheck-lib-core: all checks green");
