// A scenario's figures reach its result (runner.ts, 4433t, card 0.130 / 0.136).
// Holds: `ctx.figures` merges into the result's `metrics`, green or red; a run
// that gives none has no `metrics` at all (the door's row stays as before).
// Lauf:  npx tsx tests/scenario-figures.smoke.mjs
import { runScenario } from "../src/app/lib/testmode/runner.ts";
let failed = 0;
const ok = (c, l, d = "") => { if (!c) { failed++; console.error(`✗ ${l} ${d}`); } else console.log(`✓ ${l}`); };
const sc = (run) => ({ id: "connection.x", category: "connection", needs: [], steps: ["a"], sections: ["0.136"], run });
const green = await runScenario(sc(async (ctx) => { ctx.figures({ a: 1 }); ctx.figures({ b: null }); }), { role: "test" });
ok(green.ok && JSON.stringify(green.metrics) === '{"a":1,"b":null}', "green: both figures merged", JSON.stringify(green));
const red = await runScenario(sc(async (ctx) => { ctx.figures({ a: 2 }); throw new Error("x"); }), { role: "test" });
ok(!red.ok && red.metrics?.a === 2, "red: the figures measured before the throw travel too", JSON.stringify(red));
const none = await runScenario(sc(async () => {}), { role: "test" });
ok(none.ok && !("metrics" in none), "no figures: no metrics field", JSON.stringify(none));
if (failed) process.exit(1);
console.log("scenario-figures: all green");
