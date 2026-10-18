// 3382bc — the service worker's activation does not hold the pages
// (src/sw.ts `activateWorker`, cut out of the file and driven).
//
// WHY: while a worker is ACTIVATING, every fetch of the pages it controls
// waits for it — and the activation awaited the reminder pass (IndexedDB
// reads, notifications) unbounded; one step that did not settle kept every
// page without its scripts. Now the activation claims the pages first and
// waits for the pass at most `ACTIVATE_REMINDER_BOUND_MS`; the pass itself is
// not cut off. (Built while chasing the WebKit reload hang of the full check
// 3382 — that hang was not this, Playwright WebKit ran without a worker — but
// the bound stands on its own.)
//
// HOLDS:
//   A1  a pass that never settles: the activation still ends, after the bound
//   A2  the pages are claimed first, before the pass starts
//   A3  a quick pass: activation ends with it (fire, then schedule), not later
//   A4  a pass that throws does not throw the activation
//   A5  the bound read from sw.ts is a few seconds (1–10 s)
//
// Runs as:  npx tsx tests/sw-activate-bound.smoke.mjs

import { cut, drive, code } from "./harness/source-reader.mjs";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const act = cut("src/sw.ts", "activateWorker");
ok(!!act.text, "stage: activateWorker cut out of sw.ts");
const boundSrc = /const ACTIVATE_REMINDER_BOUND_MS = ([^;]+);/.exec(code("src/sw.ts"))?.[1];
const BOUND = boundSrc ? Function(`return (${boundSrc});`)() : NaN;
ok(BOUND >= 1_000 && BOUND <= 10_000, `A5 the bound in sw.ts is a few seconds (${BOUND} ms)`);

/** One activation with the given pass; the bound shortened to `bound` ms. */
async function run({ fire, schedule = async () => {}, bound = 80 }) {
  const order = [];
  const fn = drive(act.text, {
    self: { clients: { claim: async () => { order.push("claim"); } } },
    fireDueReminders: async () => { order.push("fire"); return fire(); },
    scheduleNextCheck: async () => { order.push("schedule"); return schedule(); },
    ACTIVATE_REMINDER_BOUND_MS: bound,
    setTimeout,
  }, { strict: true, name: "src/sw.ts" }).value;
  const t0 = Date.now();
  // A guard of our own: an activation that never ends must fail this test, not hang it.
  const ended = await Promise.race([fn().then(() => "ended", () => "threw"), new Promise((r) => setTimeout(() => r("hung"), 2_000))]);
  return { ended, ms: Date.now() - t0, order };
}

{
  const r = await run({ fire: () => new Promise(() => {}) });
  ok(r.ended === "ended", `A1 a pass that never settles: the activation ends (${r.ended})`);
  ok(r.ms >= 70 && r.ms < 1_000, `A1 … after the bound (${r.ms} ms)`);
  ok(r.order[0] === "claim" && r.order[1] === "fire", `A2 claimed first, then the pass (${r.order.join(",")})`);
}
{
  const r = await run({ fire: async () => 1, bound: 1_500 });
  ok(r.ended === "ended" && r.ms < 500, `A3 a quick pass: activation ends with it (${r.ms} ms)`);
  ok(r.order.join(",") === "claim,fire,schedule", `A3 … fire, then schedule (${r.order.join(",")})`);
}
{
  const r = await run({ fire: async () => { throw new Error("idb"); } });
  ok(r.ended === "ended", `A4 a throwing pass does not throw the activation (${r.ended})`);
}

console.log(`\nsw-activate-bound: ${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
