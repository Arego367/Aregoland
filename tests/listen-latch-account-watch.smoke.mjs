// 3202bb — the „Nachrichten kommen gerade nicht an" watch waits for an account
// (src/app/lib/listen-latch.ts `holdListenLatchWatch` / `startListenLatchWatch`).
//
// THE FINDING (tester 3202ba, first start of a fresh Android emulator): the
// banner showed right after the new account stood and went away by itself. The
// 30 s watch ran from the app's load, but receiving is only set up once an
// account exists — a welcome flow longer than 30 s read as „stuck".
//
// HOLDS:
//   W1  no account yet (watch held): long past the watch time, no failure
//   W2  setup starts: the clock counts from there, not from load
//   W3  a setup that then really hangs still counts as stuck after the watch time
//   W4  a reported setup failure shows even while the watch is held
//   W5  opening the latch ends every failure
//
// Runs as:  npx tsx tests/listen-latch-account-watch.smoke.mjs

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

let now = 1000;
Object.defineProperty(globalThis, "performance", { value: { now: () => now, mark() {} }, configurable: true });
const events = [];
globalThis.window = {
  addEventListener() {}, removeEventListener() {},
  dispatchEvent(e) { events.push(e.type); return true; },
};
globalThis.Event = class { constructor(type) { this.type = type; } };

const latch = await import("../src/app/lib/listen-latch.ts");
const WATCH = latch.LISTEN_LATCH_WATCH_MS;

latch.armListenLatch();
latch.holdListenLatchWatch();
now += WATCH * 4;
ok(latch.listenLatchFailure() === null, "W1 no account: no failure long after the watch time");
ok(events.includes(latch.LISTEN_LATCH_WATCH_EVENT), "W1 holding announces the watch event");

latch.startListenLatchWatch();
ok(latch.listenLatchArmedAt() === now, "W2 setup start restarts the clock");
now += WATCH - 1;
ok(latch.listenLatchFailure() === null, "W2 just under the watch time from setup start: no failure");
now += 1;
ok(latch.listenLatchFailure() === "stuck", "W3 a setup hanging past the watch time is stuck");

latch.holdListenLatchWatch();
latch.reportListenSetupFailure(new Error("probe"));
ok(latch.listenLatchFailure() === "setup", "W4 a reported failure shows while held");

latch.openListening();
ok(latch.listenLatchFailure() === null, "W5 an open latch ends the failure");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
