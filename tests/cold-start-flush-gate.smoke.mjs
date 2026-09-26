// The door in front of the shell's "frontend is ready" call (cover sheet 2037a).
//
// What is measured here is the RULE — not that a shell exists. That is exactly
// why it lives in its own module: inside `bridge.ts` it would sit behind
// `hasTauriAndroidShell()`, no test run would ever reach it, and the run would
// be green because there is no shell.
//
// The occasion: in Support #129 the call hung on an effect that re-ran on every
// render. While the line flapped it called in 123 times in 13 minutes, and the
// shell handed out its 120-second buffer every single time — 38 deliveries of
// the same notification tap.
//
// Runs as:  npx tsx tests/cold-start-flush-gate.smoke.mjs

import { createColdStartFlushGate } from "../src/app/lib/native/cold-start-flush-gate.ts";

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits for what has to happen, not a fixed 90 ms: under gate load the clock
// loses (2591). The limit is far above the 50 ms lock.
async function until(cond, limitMs = 10_000) {
  const end = Date.now() + limitMs;
  while (!cond() && Date.now() < end) await sleep(5);
}

// ── 1. An occasion after quiet runs IMMEDIATELY ─────────────────────────────
// An accepted call must not be delayed.
{
  let runs = 0;
  const gate = createColdStartFlushGate(() => { runs++; }, 50);
  gate.request();
  ok(runs === 1, "the first occasion runs at once, without waiting");
  gate.reset();
}

// ── 2. A burst collapses to one run … ───────────────────────────────────────
{
  let runs = 0;
  const gate = createColdStartFlushGate(() => { runs++; }, 50);
  for (let i = 0; i < 40; i++) gate.request();
  ok(runs === 1, `40 occasions in one go → exactly ONE run (was ${runs})`);

  // … and the last occasion is caught up, not swallowed: the WebView really
  // might have missed something in the meantime.
  await until(() => runs >= 2);
  ok(runs === 2, `exactly one catch-up run at the end of the lock (was ${runs})`);

  // After that it is quiet — the burst must not trickle on.
  // Fixed wait on purpose: absence check — no further run may come in this window.
  await sleep(90);
  ok(runs === 2, `nothing follows the catch-up run (was ${runs})`);
  gate.reset();
}

// ── 3. The Support #129 cadence, on a fake clock ────────────────────────────
// 123 occasions spread evenly over 13 minutes. A stopped clock keeps the test
// from taking 13 minutes.
{
  let runs = 0;
  let nowMs = 0;
  const GAP = 1500;
  const gate = createColdStartFlushGate(() => { runs++; }, GAP, () => nowMs);
  const SPAN = 13 * 60_000;
  const OCCASIONS = 123;
  for (let i = 0; i < OCCASIONS; i++) {
    nowMs = Math.round((i * SPAN) / OCCASIONS);
    gate.request();
  }
  // Evenly spread they arrive every 6.3 s — wider apart than the lock, so each
  // one runs on its own. That is right: the door brakes the BURST, not the
  // leisurely cadence. Which is also why the door alone was never the fix.
  ok(runs === OCCASIONS, `a leisurely cadence (6.3 s) passes unbraked (was ${runs})`);
  gate.reset();
}

// ── 4. … but the burst is braked ────────────────────────────────────────────
// This is how #129 really looked: the deliveries clustered into seconds
// (20:09:04.879 … 20:09:09.269 — 20 of them in 4.4 s).
{
  let runs = 0;
  let nowMs = 0;
  const gate = createColdStartFlushGate(() => { runs++; }, 1500, () => nowMs);
  for (let i = 0; i < 20; i++) {
    nowMs = Math.round((i * 4400) / 20); // 20 occasions in 4.4 s
    gate.request();
  }
  // 4.4 s span, 1.5 s lock → at most 3 runs instead of 20. (The catch-up run
  // hangs on a real timer and is not counted here.)
  ok(runs <= 3, `20 occasions in 4.4 s → at most 3 runs (was ${runs})`);
  ok(runs >= 1, "but at least one — nothing is swallowed entirely");
  gate.reset();
}

// ── 5. reset leaves nothing lying ───────────────────────────────────────────
{
  let runs = 0;
  const gate = createColdStartFlushGate(() => { runs++; }, 50);
  gate.request();       // runs at once
  gate.request();       // books the catch-up run
  gate.reset();
  // Fixed wait on purpose: absence check — the cancelled catch-up run may not fire in this window.
  await sleep(90);
  ok(runs === 1, `a cancelled catch-up run does not fire (was ${runs})`);
}

console.log(failed === 0 ? "\n— door in front of the shell buffer OK —" : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
