// Build check 5903 — a test scenario never makes a React root of its own.
//
// A scenario that draws a surface removes it in its `finally`. A scenario that
// hangs past its time is given up by the runner, its `finally` never runs, and
// the surface stays on the screen until the app reloads: 5903, the „Testlauf"
// sheet of connection.dialog-centre stood open on kind2 for 1.5 h and
// connection.device-back went red on it. `probeRoot` (src/app/lib/testmode/
// probe-root.ts) ties the root to the run's abort signal, so it goes when the
// time is up. Checked: no file of the test mode but probe-root.ts names
// `createRoot`.
//
// CROSS-CHECKED: a `createRoot(` put back into catalog.ts turns this red.
//
// Run: node scripts/check-probe-root.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const dirs = ["src/app/lib/testmode", "src/app/components/testmode"].map((d) => join(repo, d));
const allowed = join(repo, "src/app/lib/testmode/probe-root.ts");
const bad = [];
for (const dir of dirs) {
  (function walk(d) {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|mjs)$/.test(name) && p !== allowed) {
        readFileSync(p, "utf8").split("\n").forEach((line, i) => {
          if (/\bcreateRoot\b/.test(line)) bad.push(`${relative(repo, p)}:${i + 1}: ${line.trim()}`);
        });
      }
    }
  })(dir);
}
if (bad.length) {
  console.error("✗ a test scenario makes its own React root — use probeRoot(ctx.signal, …) so a timed-out run takes its surface with it (5903):");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log("✓ every test-mode React root goes with its run (probeRoot)");
