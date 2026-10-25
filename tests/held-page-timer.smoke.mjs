// A timer that knows when the page stood still (3789).
//
// The Mac holds a visible page for tens of seconds; the caller's ring timeout,
// due inside such a hold, ended the call before the callee's decline that had
// queued meanwhile was read („kind2 hat nicht abgelehnt“). A timer that comes
// more than HELD_LATE_MS late now gives the page HELD_GRACE_MS first.
//
// Part 1 drives the pure timer with a fake clock. Part 2 reads that the ring
// timeout uses it and names the lateness.
//
// Counter-check (→ red): tests/mutants/tests/held-page-timer.smoke.mjs.patch
// (a late timer fires at once).
//
// Run:  npx tsx tests/held-page-timer.smoke.mjs

import { readFileSync } from "node:fs";
import {
  armHeldAwareTimer,
  HELD_GRACE_MS,
  HELD_LATE_MS,
  lateText,
} from "../src/app/lib/held-page-timer.ts";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

/** A fake clock: timers run only when `run` is told how far the page got. */
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const pending = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; pending.set(id, { fn, at: now + ms }); return id; },
    clearTimeout: (id) => { pending.delete(id); },
    now: () => now,
    /** The page runs again at `t`: every timer due by then fires, in due order. */
    runUntil(t) {
      for (;;) {
        const due = [...pending.entries()].filter(([, p]) => p.at <= t).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].fn();
      }
      now = t;
    },
    /** The page was held until `t`: it wakes there, late timers fire at `t`. */
    holdUntil(t) {
      now = t;
      for (;;) {
        const due = [...pending.entries()].filter(([, p]) => p.at <= t).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        due[1].fn();
      }
    },
    size: () => pending.size,
  };
}

console.log("\n— on time —");
{
  const t = fakeTimers();
  const fired = [];
  armHeldAwareTimer(30_000, (late) => fired.push(late), undefined, t);
  t.runUntil(29_999);
  ok("not before its time", fired.length === 0);
  t.runUntil(30_000);
  ok("fires on time, late 0", fired.length === 1 && fired[0] === 0);
}
{
  const t = fakeTimers();
  const fired = [];
  armHeldAwareTimer(30_000, (late) => fired.push(late), undefined, t);
  t.holdUntil(30_000 + HELD_LATE_MS);
  ok("a little late is still on time (no grace)", fired.length === 1 && fired[0] === 0);
}

console.log("\n— held page —");
{
  const t = fakeTimers();
  const fired = [];
  const held = [];
  armHeldAwareTimer(30_000, (late) => fired.push(late), (late) => held.push(late), t);
  t.holdUntil(41_000);
  ok("a held timer does not fire in the breath the page wakes", fired.length === 0);
  ok("it says how late it was", held.length === 1 && held[0] === 11_000);
  // What queued during the hold runs now — the decline cancels the timer.
  t.runUntil(41_000 + HELD_GRACE_MS - 1);
  ok("still waiting inside the grace", fired.length === 0);
  t.runUntil(41_000 + HELD_GRACE_MS);
  ok("fires after the grace, naming the lateness", fired.length === 1 && fired[0] === 11_000);
}
{
  const t = fakeTimers();
  const fired = [];
  const cancel = armHeldAwareTimer(30_000, (late) => fired.push(late), undefined, t);
  t.holdUntil(41_000);
  cancel(); // the queued decline ended the call
  t.runUntil(60_000);
  ok("a cancel inside the grace holds", fired.length === 0 && t.size() === 0);
}
{
  const t = fakeTimers();
  const fired = [];
  const cancel = armHeldAwareTimer(30_000, (late) => fired.push(late), undefined, t);
  cancel();
  t.runUntil(60_000);
  ok("a cancel before its time holds", fired.length === 0);
}
ok("lateText names a held page", lateText(41_400) === ", 41 s zu spät (Seite stand)");
ok("lateText says nothing on time", lateText(0) === "");

console.log("\n— the ring timeout uses it —");
{
  // N2 (3851j): the call's state machine arms the ring deadline; the manager
  // carries out its `arm` command — the ring timer as a held-aware one.
  const cm = readFileSync(new URL("../src/app/lib/call-manager.ts", import.meta.url), "utf8");
  const arm = cm.slice(cm.indexOf("private arm(timer: CallTimer"), cm.indexOf("private disarm("));
  const ring = arm.slice(arm.indexOf("if (timer === 'ring') {"), arm.indexOf("const handle = setTimeout("));
  ok("the ring timeout is a held-aware timer", ring !== "" && /armHeldAwareTimer\(ms,/.test(ring));
  ok("its trail line names the lateness", ring.includes("nicht angenommen${lateText(lateMs)}"));
  ok("no plain setTimeout left in it", ring !== "" && !/\bsetTimeout\(/.test(ring));
  const { CallMachine, RING_TIMEOUT_MS } = await import("../src/app/lib/call-machine.ts");
  const m = new CallMachine();
  const offer = m.act({ e: "signal", signal: { action: "offer", callType: "audio", sdp: "v=0" } });
  ok("the machine arms the ring deadline at 30 s", offer.some((c) => c.c === "arm" && c.timer === "ring" && c.ms === RING_TIMEOUT_MS) && RING_TIMEOUT_MS === 30_000);
}

console.log(failed ? `\n✗ ${failed} failed` : "\n✓ all green");
process.exit(failed ? 1 : 0);
