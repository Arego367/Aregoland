// 3642bf (card 0.134.3) — nothing the boot loads before the core may run on
// the core.
//
// The app model runs in the core (WebAssembly). `main.tsx` starts it
// (`startCore`) after the restore and the vault and before the app's code;
// whatever `main.tsx` imports STATICALLY is loaded before that, so if any of
// it reached `src/app/lib/core/app-core.ts`, a call into a card could run with
// no core and the start would die. On the dev server `app-core.ts` waits for
// the core when imported (vite.config.ts `coreDevWaitPlugin`, for specs that
// seed through the app's functions) — this check is what makes that wait
// hide nothing: the production boot never imports it early.
//
// HOLDS:
//   O1  the static import closure of src/main.tsx does not hold app-core.ts
//   O2  main.tsx starts the core before it imports main-app (both paths)
//   O3  the cards module (card 0.134.5) is never imported statically
//   O4  nor is the MLS module (3901s, CEO 3901n)
//
// Runs as:  npx tsx tests/core-boot-order.smoke.mjs

import { existsSync } from "node:fs";
import path from "node:path";
import { code } from "./harness/source-reader.mjs";

const root = path.resolve(import.meta.dirname, "..");
let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};

function resolve(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.join(root, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null; // a package
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(c) && !c.endsWith("/")) {
      try { if (/\.(ts|tsx|js|mjs)$/.test(c)) return c; } catch { /* next */ }
    }
  }
  return null;
}

/** Static imports only: `import … from "x"`, `import "x"`, `export … from "x"` — never `import("x")`. */
function staticImports(file) {
  const text = code(path.relative(root, file));
  const out = [];
  for (const m of text.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?(?:[^"'`;]*?\s+from\s+)?["']([^"']+)["']/g)) {
    if (/^\s*(?:import|export)\s+type\s/.test(m[0].replace(/^[;\n]/, ""))) continue; // erased at build
    out.push(m[1]);
  }
  return out;
}

const start = path.join(root, "src/main.tsx");
const seen = new Set();
const todo = [start];
while (todo.length) {
  const f = todo.pop();
  if (seen.has(f)) continue;
  seen.add(f);
  for (const spec of staticImports(f)) {
    const r = resolve(f, spec);
    if (r && !seen.has(r)) todo.push(r);
  }
}
const appCore = path.join(root, "src/app/lib/core/app-core.ts");
ok(seen.size > 3, `stage: the boot's static closure is read (${seen.size} files)`);
ok(!seen.has(appCore), "O1 the boot's static imports do not reach the core's app model");

const main = code("src/main.tsx");
const fnStart = main.indexOf("async function bootOnStore");
const body = main.slice(fnStart);
const demoAt = main.indexOf("if (demoRequested)");
const demo = main.slice(demoAt, main.indexOf('import("./main-app")', demoAt) + 20);
ok(fnStart > 0 && body.indexOf("await startCore()") >= 0 && body.indexOf("await startCore()") < body.indexOf('import("./main-app")'),
  "O2 the boot starts the core before it loads main-app");
ok(demo.indexOf("await startCore()") >= 0 && demo.indexOf("await startCore()") < demo.indexOf('import("./main-app")'),
  "O2 so does the demo");

// O3 (3642by, card 0.134.5): the cards module is loaded only dynamically — a
// static import of its loader or glue anywhere would put it back into the start.
import { readdirSync } from "node:fs";
const statisch = [];
(function walk(rel) {
  for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== "locales" && e.name !== "wasm") walk(path.join(rel, e.name)); continue; }
    if (!/\.(ts|tsx)$/.test(e.name)) continue;
    const f = path.join(root, rel, e.name);
    for (const spec of staticImports(f)) if (/cards-core|aregoland_cards/.test(spec)) statisch.push(`${rel}/${e.name} → ${spec}`);
  }
})("src");
ok(statisch.filter((s) => !s.startsWith("src/app/lib/core/cards-core.ts")).length === 0, `O3 nothing imports the cards module statically${statisch.length ? ` (${statisch.join(", ")})` : ""}`);

// O4 (3901s, CEO 3901n): the MLS module is loaded only dynamically too — a
// static import of its loader or glue would pull openmls into the chunk that
// imports it, for every device.
const mlsStatisch = [];
(function walk(rel) {
  for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== "locales" && e.name !== "wasm") walk(path.join(rel, e.name)); continue; }
    if (!/\.(ts|tsx)$/.test(e.name)) continue;
    const f = path.join(root, rel, e.name);
    for (const spec of staticImports(f)) if (/mls-core|aregoland_mls/.test(spec)) mlsStatisch.push(`${rel}/${e.name} → ${spec}`);
  }
})("src");
ok(mlsStatisch.filter((s) => !s.startsWith("src/app/lib/core/mls-core.ts")).length === 0, `O4 nothing imports the MLS module statically${mlsStatisch.length ? ` (${mlsStatisch.join(", ")})` : ""}`);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\ncore-boot-order: all checks passed");
