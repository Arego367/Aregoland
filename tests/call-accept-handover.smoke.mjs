// 3793 — „Annehmen" hands the buffered offer to the chat as long as the caller rings.
//
// The iPhone (24.10) accepted kind's calls, opened the chat — and the App's
// hand-over had given up after ~5 s (100 tries) before the chat's call handler
// stood. The offer stayed buffered, the caller rang into its timeout, and the
// callee's call steps said nothing after „Banner klingelt".
//
// Mutant: tests/mutants/tests/call-accept-handover.smoke.mjs.patch (the old ~5 s window).
// Run:  npx tsx tests/call-accept-handover.smoke.mjs

import { readFileSync } from "node:fs";
import { handOverAcceptedCall, ACCEPT_HANDOVER_MS } from "../src/app/lib/call-accept-handover.ts";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

/** A fake clock: `schedule` queues, `run` drains in time order. */
function world() {
  let t = 0;
  const queue = [];
  return {
    now: () => t,
    schedule: (fn, ms) => queue.push({ at: t + ms, fn }),
    run(untilMs, onTick = () => {}) {
      while (queue.length) {
        queue.sort((a, b) => a.at - b.at);
        const next = queue.shift();
        if (next.at > untilMs) break;
        t = next.at;
        onTick(t);
        next.fn();
      }
    },
  };
}

function trial(handlerAtMs, { cancelAtMs = null } = {}) {
  const w = world();
  const logs = [];
  const delivered = [];
  const token = { cancelled: false };
  let handler = null;
  handOverAcceptedCall({
    room: "r1", token,
    handler: () => handler,
    deliver: (h) => delivered.push(h),
    log: (ev, d) => logs.push(`${ev}: ${d}`),
    now: w.now, schedule: w.schedule,
  });
  w.run(120_000, (t) => {
    if (handlerAtMs !== null && t >= handlerAtMs) handler = "chat";
    if (cancelAtMs !== null && t >= cancelAtMs) token.cancelled = true;
  });
  return { logs, delivered };
}

console.log("\n— The chat stands late —");
{
  const r = trial(12_000);
  ok("a handler that stands after 12 s still gets the offer", r.delivered.length === 1);
  ok("the hand-over writes a call step with its time", r.logs.some((l) => l.startsWith("Annehmen an den Chat übergeben: nach 12.0 s")));
}
{
  const r = trial(100);
  ok("a handler standing at once gets it at once", r.delivered.length === 1 && r.logs[0].includes("nach 0.1 s"));
}

console.log("\n— The chat never stands —");
{
  const r = trial(null);
  ok("nothing is delivered", r.delivered.length === 0);
  ok("the give-up is a FEHLER line (a call key line)", r.logs.length === 1 && r.logs[0].startsWith("FEHLER Annehmen"));
  ok("it waits as long as the caller rings", r.logs[0].includes(`${ACCEPT_HANDOVER_MS / 1000} s ohne Anruf-Empfänger`));
}
{
  const r = trial(ACCEPT_HANDOVER_MS + 5_000);
  ok("a handler after the caller stopped ringing gets nothing", r.delivered.length === 0);
}

console.log("\n— Taken back —");
{
  const r = trial(10_000, { cancelAtMs: 3_000 });
  ok("a cancelled accept delivers nothing and stays silent", r.delivered.length === 0 && r.logs.length === 0);
}

console.log("\n— Wired —");
{
  const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  ok("App hands the accepted call over through handOverAcceptedCall", /handOverAcceptedCall\(\{[\s\S]{0,200}handler: \(\) => activeChatCallRef\.current/.test(app));
  ok("the old 100-try loop is gone", !app.includes("++tries > 100"));
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
