// 3491 — the renegotiate loop never stops, but its pause grows
// (renegotiate-ladder.ts, driven by p2p-manager.ts `scheduleRenegotiate`).
//
// THE FINDING (diagnose #89, 20.10.): after `peer state disconnected` a
// Windows app asked its frozen Android sibling for a fresh offer every 85 s
// (`reoffer-request try=1..28+`) — the sibling's socket stood in the room, its
// web layer slept and never answered.
//
// HOLDS (the pure ladder, walked the way p2p-manager walks it: delay → try →
// next step → cleanup grace → after cleanup):
//   L1  anchor 896: the fast ladder still runs its five steps first
//   L2  an hour of a dead channel costs at most 12 tries, not ~45
//   L3  the pause never exceeds RENEGOTIATE_IDLE_RETRY_MAX_MS (+ cleanup grace)
//   L4  anchor 896: it never stops — a day still has tries at its end
//   L5  a reset (success / peer_joined) starts the fast ladder again
//
// Runs as:  npx tsx tests/renegotiate-ladder-ceiling.smoke.mjs

import {
  renegotiateAfterCleanup, renegotiateDelayMs, renegotiateNextStep, renegotiateNumbers, renegotiateReset,
} from "../src/app/lib/renegotiate-ladder.ts";

// 5984d: the ladder's numbers are the core's.
const { cleanupMs: RENEGOTIATE_CLEANUP_MS, delaysMs: RENEGOTIATE_DELAYS_MS, idleRetryMaxMs: RENEGOTIATE_IDLE_RETRY_MAX_MS } = renegotiateNumbers();

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

/** Walks the ladder for `ms`; returns the times of the tries. */
function walk(ms) {
  let l = renegotiateReset();
  let t = 0;
  const tries = [];
  for (;;) {
    t += renegotiateDelayMs(l);
    if (t > ms) break;
    l = { ...l, attempts: l.attempts + 1 };
    tries.push(t);
    if (renegotiateNextStep(l) === "cleanup") {
      t += RENEGOTIATE_CLEANUP_MS;
      l = renegotiateAfterCleanup(l);
    }
  }
  return tries;
}

const hour = walk(3600_000);
const fast = RENEGOTIATE_DELAYS_MS.reduce((a, b) => a + b, 0);
ok(hour.length >= 5 && hour[4] === fast, `L1 the fast ladder runs its five steps (5th at ${hour[4]} ms)`);
ok(hour.length <= 12, `L2 an hour of a dead channel: ${hour.length} tries`);
const day = walk(24 * 3600_000);
const gaps = day.slice(1).map((v, i) => v - day[i]);
ok(Math.max(...gaps) <= RENEGOTIATE_IDLE_RETRY_MAX_MS + RENEGOTIATE_CLEANUP_MS, `L3 the longest pause is ${Math.round(Math.max(...gaps) / 60_000)} min`);
ok(day[day.length - 1] > 23 * 3600_000, `L4 it never stops (last try after ${Math.round(day[day.length - 1] / 3600_000)} h, ${day.length} in a day)`);
ok(renegotiateDelayMs(renegotiateReset()) === RENEGOTIATE_DELAYS_MS[0], "L5 a reset starts the fast ladder again");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
