// The resend wake ends with the absence (3435b).
//
// THE FINDING (diagnose #48, #66): a guardian's Windows app knocked its
// child's phone with the silent `revoke` wake every five minutes for six hours
// and more. The guardian bridge has no deadline (it ends on an event), so
// bound 3 of `resend-wake.ts` never ended, and the curve's pause stops growing
// at five minutes.
//
// WHAT THIS RUN ASSERTS:
//
//   1  a target that stays away and keeps an item without end gets exactly
//      RESEND_KNOCKS_PER_ABSENCE knocks, then none — the sweep does not start
//      it again while it stays away;
//   2  once the target's room got its line, its count starts over and a
//      new absence gets knocks again;
//   3  bound 3 still holds: without a live item, no knock at all;
//   4  3491 (#89): a target that only shows up on the signaling server for a
//      thaw (present, no line) and goes again does NOT start the count over.
//   5  3536c (#100): an app start does NOT start the count over either — the
//      count is kept (spentStore); a line still ends it, and a kept count past
//      RESEND_COUNT_KEEP_MS is dropped.
//   6  4691c (#215): a knock that never reached the server (`Netzfehler`)
//      does not spend one of the count — every second knock failed in ~30 ms
//      and the count still climbed; the real knocks still stop at the cap.
//   7  5579 (#331): a dead phone is not knocked once a minute — the first
//      knock goes at once, the gaps after it grow (1, 2, 4, 8, 16 min) and
//      stop at RESEND_BACKOFF_MAX_MS, even when the curve itself would let
//      every minute through; an app start in between does not shorten a gap.
//
// Runs as:  npx tsx tests/resend-wake-cap.smoke.mjs

import assert from "node:assert/strict";
import { createResendWaker, RESEND_BACKOFF_MAX_MS, RESEND_COUNT_KEEP_MS, RESEND_KNOCKS_PER_ABSENCE, RESEND_SWEEP_MS } from "../src/app/lib/resend-wake.ts";

function world({ live = true, store, state: carried, start = 1_000_000, flatCurve = false } = {}) {
  let now = start;
  let timers = [];
  let seq = 0;
  const state = carried ?? { presence: "absent", connected: false, knocks: 0 };
  const waker = createResendWaker({
    now: () => now,
    presence: () => state.presence,
    connected: () => state.connected,
    targetOfRoom: () => "child-device",
    hasLiveItem: async () => live,
    // The curve at its cap: a five-minute pause after every knock.
    // 5579: `flatCurve` — the curve lets every knock through (its first five minutes).
    nextWakeDueAt: (_t, at) => (state.lastKnock && !flatCurve ? Math.max(at, state.lastKnock + 5 * 60_000) : at),
    knock: async () => {
      state.tries = (state.tries ?? 0) + 1;
      if (state.failEvery && state.tries % state.failEvery === 0) return "Netzfehler";
      state.knocks += 1; state.lastKnock = now; (state.at ??= []).push(now); return "200";
    },
    minGapMs: 20_000,
    firstLookMs: 5_000,
    listWaitingRooms: async () => ["room:child"],
    setTimer: (fn, ms) => { const t = { id: ++seq, at: now + ms, fn }; timers.push(t); return t.id; },
    clearTimer: (id) => { timers = timers.filter((t) => t.id !== id); },
    spentStore: store,
  });
  const run = async (ms) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      await t.fn();
    }
    now = end;
  };
  return { waker, state, run, now: () => now };
}

// 1 — the cap.
{
  const { waker, state, run } = world();
  waker.start();
  await run(24 * 3600_000);
  assert.equal(state.knocks, RESEND_KNOCKS_PER_ABSENCE, `a day away: ${state.knocks} knocks, not ${RESEND_KNOCKS_PER_ABSENCE}`);
  console.log(`ok 1 — a day away ends after ${RESEND_KNOCKS_PER_ABSENCE} knocks`);

  // 2 — back on the line, then away again: a new count.
  state.presence = "present";
  state.connected = true;
  await run(RESEND_SWEEP_MS * 2);
  assert.equal(state.knocks, RESEND_KNOCKS_PER_ABSENCE, "no knock while it is there");
  state.presence = "absent";
  state.connected = false;
  await run(24 * 3600_000);
  assert.equal(state.knocks, 2 * RESEND_KNOCKS_PER_ABSENCE, `second absence: ${state.knocks} knocks`);
  console.log("ok 2 — a return starts the count over");
  waker.stop();
}

// 3 — without a live item nothing knocks.
{
  const { waker, state, run } = world({ live: false });
  waker.start();
  await run(3600_000);
  assert.equal(state.knocks, 0);
  console.log("ok 3 — no live item, no knock");
  waker.stop();
}

// 4 — thaw flapping: present for a moment, no line, away again — no new count.
{
  const { waker, state, run } = world();
  waker.start();
  await run(24 * 3600_000);
  for (let i = 0; i < 20; i++) {
    state.presence = "present";
    await run(RESEND_SWEEP_MS * 2);
    state.presence = "absent";
    await run(3600_000);
  }
  assert.equal(state.knocks, RESEND_KNOCKS_PER_ABSENCE, `20 thaws without a line: ${state.knocks} knocks`);
  console.log("ok 4 — a thaw without a line does not start the count over");
  waker.stop();
}

// 5 — app starts: the count is kept, a line still ends it, an old one is dropped.
{
  let kept = {};
  const store = { load: () => structuredClone(kept), save: (s) => { kept = structuredClone(s); } };
  let w = world({ store });
  w.waker.start();
  await w.run(24 * 3600_000);
  assert.equal(w.state.knocks, RESEND_KNOCKS_PER_ABSENCE);
  // Twenty app starts (a wake brings the killed app up each time), each an hour.
  for (let i = 0; i < 20; i++) {
    w.waker.stop();
    w = world({ store, state: w.state, start: w.now() });
    w.waker.start();
    await w.run(3600_000);
  }
  assert.equal(w.state.knocks, RESEND_KNOCKS_PER_ABSENCE, `20 app starts while away: ${w.state.knocks} knocks`);
  // The line comes, the app starts again, the target goes: a new round.
  w.state.presence = "present";
  w.state.connected = true;
  await w.run(RESEND_SWEEP_MS * 2);
  assert.deepEqual(kept, {}, "a line clears the kept count");
  w.waker.stop();
  w.state.presence = "absent";
  w.state.connected = false;
  w = world({ store, state: w.state, start: w.now() });
  w.waker.start();
  await w.run(24 * 3600_000);
  assert.equal(w.state.knocks, 2 * RESEND_KNOCKS_PER_ABSENCE, "a new absence after the line knocks again");
  // A kept count older than RESEND_COUNT_KEEP_MS is not read back.
  w.waker.stop();
  w = world({ store, state: w.state, start: w.now() + RESEND_COUNT_KEEP_MS });
  w.waker.start();
  await w.run(24 * 3600_000);
  assert.equal(w.state.knocks, 3 * RESEND_KNOCKS_PER_ABSENCE, "an old kept count is dropped");
  console.log("ok 5 — an app start keeps the count; the line or its age ends it");
  w.waker.stop();
}

// 6 — a knock that never left is not counted.
{
  const { waker, state, run } = world({ state: { presence: "absent", connected: false, knocks: 0, failEvery: 2 } });
  waker.start();
  await run(24 * 3600_000);
  assert.equal(state.knocks, RESEND_KNOCKS_PER_ABSENCE, `with every second knock not sent: ${state.knocks} real knocks`);
  assert.ok(state.tries >= 2 * RESEND_KNOCKS_PER_ABSENCE - 1, `the unsent ones were tried again (${state.tries} tries)`);
  console.log("ok 6 — a knock that never reached the server spends nothing");
  waker.stop();
}

// 7 — the gaps grow, the first knock is immediate, a start keeps the gap.
{
  let kept = {};
  const store = { load: () => structuredClone(kept), save: (s) => { kept = structuredClone(s); } };
  let w = world({ store, flatCurve: true });
  w.waker.consider(["room:child"]);
  await w.run(5_000);
  assert.equal(w.state.knocks, 1, "the first knock goes at the first look");
  await w.run(14 * 60_000);
  assert.equal(w.state.knocks, 4, `14 min after the first knock: ${w.state.knocks} knocks, not one a minute`);
  // an app start between two knocks: the next still waits for its gap (8 min after the 4th)
  w.waker.stop();
  const at4 = w.state.at[3];
  w = world({ store, state: w.state, start: w.now(), flatCurve: true });
  w.waker.consider(["room:child"]);
  await w.run(at4 + 8 * 60_000 - w.now() - 1);
  assert.equal(w.state.knocks, 4, "a start does not shorten the gap");
  await w.run(24 * 3600_000);
  assert.equal(w.state.knocks, RESEND_KNOCKS_PER_ABSENCE);
  const gaps = w.state.at.slice(1).map((t, i) => t - w.state.at[i]);
  assert.deepEqual(gaps.slice(0, 5), [1, 2, 4, 8, 16].map((m) => m * 60_000), `gaps ${gaps}`);
  assert.ok(gaps.slice(5).every((g) => g === RESEND_BACKOFF_MAX_MS), `capped gaps ${gaps}`);
  console.log(`ok 7 — gaps ${gaps.map((g) => g / 60_000).join(", ")} min`);
  w.waker.stop();
}
