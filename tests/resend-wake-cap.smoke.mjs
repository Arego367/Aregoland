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
//
// Runs as:  npx tsx tests/resend-wake-cap.smoke.mjs

import assert from "node:assert/strict";
import { createResendWaker, RESEND_KNOCKS_PER_ABSENCE, RESEND_SWEEP_MS } from "../src/app/lib/resend-wake.ts";

function world({ live = true } = {}) {
  let now = 1_000_000;
  let timers = [];
  let seq = 0;
  const state = { presence: "absent", connected: false, knocks: 0 };
  const waker = createResendWaker({
    now: () => now,
    presence: () => state.presence,
    connected: () => state.connected,
    targetOfRoom: () => "child-device",
    hasLiveItem: async () => live,
    // The curve at its cap: a five-minute pause after every knock.
    nextWakeDueAt: (_t, at) => (state.lastKnock ? Math.max(at, state.lastKnock + 5 * 60_000) : at),
    knock: async () => { state.knocks += 1; state.lastKnock = now; return "200"; },
    minGapMs: 20_000,
    firstLookMs: 5_000,
    listWaitingRooms: async () => ["room:child"],
    setTimer: (fn, ms) => { const t = { id: ++seq, at: now + ms, fn }; timers.push(t); return t.id; },
    clearTimer: (id) => { timers = timers.filter((t) => t.id !== id); },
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
  return { waker, state, run };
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
