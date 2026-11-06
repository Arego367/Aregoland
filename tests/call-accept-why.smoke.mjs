// 3836 — an accepted call that finds no chat says why: the chat's code piece, or a caught screen error.
//
// The grandparents' Mac (25.10) accepted freund's call, the chat was the open
// screen, and for 30 s no call handler stood. The FEHLER line said only „30 s
// ohne Anruf-Empfänger" — not whether the chat's piece was still coming, had
// failed, or the screen had crashed. A ringing 1:1 call now fetches the piece
// while it rings, and the give-up names its phase first in the line.
//
// Mutant: tests/mutants/tests/call-accept-why.smoke.mjs.patch (the reason left out of the line).
// Run:  npx tsx tests/call-accept-why.smoke.mjs

import { readFileSync } from "node:fs";
import { handOverAcceptedCall } from "../src/app/lib/call-accept-handover.ts";
import { trackChunk, chunkPhase, chunkPhaseText, noteStallWatch } from "../src/app/lib/chunk-phase.ts";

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

function trial(handlerAtMs, { cancelAtMs = null, why } = {}) {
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
    ...(why ? { why } : {}),
  });
  w.run(120_000, (t) => {
    if (handlerAtMs !== null && t >= handlerAtMs) handler = "chat";
    if (cancelAtMs !== null && t >= cancelAtMs) token.cancelled = true;
  });
  return { logs, delivered };
}

console.log("\n— 3836: the give-up says why —");
{
  let asked = 0;
  const r = trial(null, { why: () => { asked++; return "Stück unterwegs 30.1 s"; } });
  ok("the reason is asked once, at the give-up", asked === 1);
  ok("it stands first in the line's detail (a red keeps the callee's start)", r.logs[0].startsWith("FEHLER Annehmen: der Chat nahm den Anruf nicht entgegen: Stück unterwegs 30.1 s; "));
  const t = trial(2_000, { why: () => { asked++; return "x"; } });
  ok("a hand-over that worked asks no reason", asked === 1 && t.delivered.length === 1);
  const c = trial(null, { why: () => { throw new Error("boom"); } });
  ok("a failing reason still writes the FEHLER line", c.logs.length === 1 && c.logs[0].startsWith("FEHLER Annehmen"));
}
{
  let clock = 1_000;
  const now = () => clock;
  ok("a piece never asked says so", chunkPhaseText("t-none") === "Stück nie angefragt");
  let resolve;
  const load = trackChunk("t-ok", () => new Promise((r) => { resolve = r; }), now);
  const p = load();
  clock = 32_200;
  ok("a piece on its way says since when, and that no watch stands", chunkPhaseText("t-ok", clock) === "Stück unterwegs 31.2 s (keine Wache)");
  // 4409: elternteil's iPhone held the chat's piece 1017 s — the line now says what its stall watch found.
  noteStallWatch("t-ok", "waiting", 2_000);
  ok("4409 a watch still in its first wait says since when", chunkPhaseText("t-ok", clock) === "Stück unterwegs 31.2 s (Wache wartet (seit 30 s))");
  noteStallWatch("t-ok", "silent", 20_000);
  noteStallWatch("t-ok", "held", 29_200);
  ok("4409 a watch held by a call says so, with its probe count", chunkPhaseText("t-ok", clock) === "Stück unterwegs 31.2 s (Wache: Anruf hält Neustart, 2. Prüfung vor 3 s)");
  noteStallWatch("t-ok", "silent", 32_200);
  ok("4409 a silent server is named", chunkPhaseText("t-ok", clock).includes("Wache: Server stumm, 3. Prüfung vor 0 s"));
  noteStallWatch("t-ok", "braked", 32_200);
  ok("4409 the brake gap is named", chunkPhaseText("t-ok", clock).includes("Wache: Neustart gebremst"));
  resolve({});
  await p;
  ok("a piece that came says how long it took", chunkPhaseText("t-ok") === "Stück da (in 31.2 s)");
  const again = load(); // the module cache: a second import answers at once
  resolve({});
  await again;
  ok("a second call keeps the first arrival", chunkPhase("t-ok").phase === "loaded" && chunkPhaseText("t-ok") === "Stück da (in 31.2 s)");
  const bad = trackChunk("t-bad", () => Promise.reject(new Error("Importing a module script failed.")), now);
  let threw = false;
  try { await bad(); } catch { threw = true; }
  ok("a failed piece still throws to lazy()", threw);
  ok("a failed piece names its error", chunkPhaseText("t-bad") === "Stück fehlgeschlagen: Importing a module script failed.");
}

console.log("\n— Wired —");
{
  const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  ok("3836: the hand-over asks the chat piece's phase", /why: \(\) => \{[\s\S]{0,300}chunkPhaseText\("chatConversation"\)/.test(app));
  ok("3836: a ringing 1:1 call fetches the chat piece", /if \(ringingOneToOne\) preloadScreen\("chatConversation"\)/.test(app));
  const chunks = readFileSync(new URL("../src/app/screen-chunks.ts", import.meta.url), "utf8");
  ok("4409: the chat's lazy piece names its watch", /lazy\(withChunkRecovery\(SCREEN_CHUNKS\.chatConversation, "chatConversation"\)\)/.test(app));
  ok("4409: the watch notes each finding", ["silent", "held", "reloading", "braked"].every((n) => chunks.includes(`note('${n}')`)));
  ok("3836: the chat piece is tracked", /chatConversation: trackChunk\('chatConversation', \(\) => import\('@\/app\/components\/ChatScreen'\)\)/.test(chunks));
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
