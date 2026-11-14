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
// 4355o: every step of the list is named — ran, skipped with its reason, or not reached.
const sc3 = (run) => ({ id: "connection.x", category: "connection", needs: [], steps: ["a", "b", "c"], sections: ["0.79"], run });
const st = (r) => JSON.stringify(r.steps);
const part = await runScenario(sc3(async (ctx) => { await ctx.step("a", async () => {}); ctx.skip("b", "no own Nest"); }), { role: "test" });
ok(part.ok && st(part) === '[{"step":"a","ran":true},{"step":"b","ran":false,"why":"no own Nest"},{"step":"c","ran":false,"why":"not reached"}]', "green: ran, skipped with reason, not reached", st(part));
const failedRun = await runScenario(sc3(async (ctx) => { await ctx.step("a", async () => {}); await ctx.step("b", async () => { throw new Error("x"); }); }), { role: "test" });
ok(!failedRun.ok && failedRun.failedStep === "b" && st(failedRun) === '[{"step":"a","ran":true},{"step":"b","ran":true},{"step":"c","ran":false,"why":"not reached"}]', "red: the failed step counts as ran, the rest not reached", st(failedRun));
const late = await runScenario(sc3(async (ctx) => { ctx.skip("a", "first said no"); await ctx.step("a", async () => {}); }), { role: "test" });
ok(late.steps[0].ran === true, "a step skipped and then run counts as ran");
const noList = await runScenario({ ...sc3(async () => {}), steps: [] }, { role: "test" });
ok(!("steps" in noList), "a scenario without steps: no steps field");
if (failed) process.exit(1);
console.log("scenario-figures: all green");
