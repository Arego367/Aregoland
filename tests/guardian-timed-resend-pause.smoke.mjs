// 3435b — the guardian's timed resend ends with the child's silence.
//
// THE FINDING (diagnose #48): a guardian's app resent the same held packages
// (child_profile_sync, child_contact_approved, guardian_audit_note,
// child_settings_update) every 17 minutes for six hours to two child devices
// that never answered — the queue has no deadline and the backoff driver came
// round at its ceiling without end.
//
// WHAT THIS RUN ASSERTS on the REAL outbox:
//
//   1  the timed driver (`flushGuardianDeliveries()`) resends to a silent child
//      device for six rounds, then leaves it out — the package stays held;
//   2  the child's pull (`flushGuardianDeliveries(childId)`) still sends, and
//      it starts the count over: the timed driver resends again;
//   3  a new package for the child starts the count over as well.
//   4  3536g (#100, #107): a child device that pulls every minute gets the same
//      unanswered package on a growing gap (1, 2, 4, 8 … ≤ 15 min), not every
//      minute; a new package of that key goes out at the next pull.
//
// Runs as:  npx tsx tests/guardian-timed-resend-pause.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

import assert from "node:assert/strict";

const { setProbeEnabled, getProbeText, clearProbe } = await import("../src/app/lib/diagnostics.ts");
const { enqueueGuardianDelivery, flushGuardianDeliveries, loadGuardianDeliveries, resetPullResendsForTests } = await import("../src/app/lib/guardian-delivery-outbox.ts");
setProbeEnabled("guardian", true);

/** How many packages the outbox handed out in `fn` — read off its own probe line. */
const handedOut = async (fn) => {
  clearProbe("guardian");
  await fn();
  return getProbeText("guardian", "t").split("\n").filter((l) => l.includes("handed_to_relay")).length;
};

const CHILD = "child-device-a";
// An audit note: the self-check reads no signature of it, so it stays held
// (it is not pruned) and it keeps being tried — the plainest package to count.
// (It was a calendar revoke until 3791, which the outbox now drops.)
const KEY = "audit:approve:1";
const note = () => ({ type: "guardian_audit_note", child_id: CHILD, aktion: "approve", timestamp: new Date().toISOString() });
assert.equal(enqueueGuardianDelivery(CHILD, KEY, note()), true);

// 1 — six timed rounds go out, the seventh does not; the package stays held.
for (let i = 1; i <= 6; i++) assert.equal(await handedOut(() => flushGuardianDeliveries()), 1, `timed round ${i}`);
assert.equal(await handedOut(() => flushGuardianDeliveries()), 0, "round 7 leaves the silent child out");
assert.equal(await handedOut(() => flushGuardianDeliveries()), 0, "and round 8");
assert.equal(loadGuardianDeliveries().length, 1, "the package stays held");
console.log("ok 1 — six timed rounds, then the silent child device is left out, package held");

// 2 — the child's pull sends, and the timed driver may go again.
assert.equal(await handedOut(() => flushGuardianDeliveries(CHILD)), 1, "the pull sends");
assert.equal(await handedOut(() => flushGuardianDeliveries()), 1, "timed round after the pull");
console.log("ok 2 — the pull sends and starts the count over");

// 3 — a new package starts the count over.
for (let i = 0; i < 6; i++) await flushGuardianDeliveries();
assert.equal(await handedOut(() => flushGuardianDeliveries()), 0, "silent again");
assert.equal(enqueueGuardianDelivery(CHILD, KEY, note()), true);
assert.equal(await handedOut(() => flushGuardianDeliveries()), 1, "timed round after a new package");
console.log("ok 3 — a new package starts the count over");

// 4 — a pull every minute for an hour: the same package goes out on a growing gap.
{
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  resetPullResendsForTests();
  assert.equal(enqueueGuardianDelivery(CHILD, KEY, note()), true);
  let sent = 0;
  for (let minute = 0; minute <= 60; minute++) {
    sent += await handedOut(() => flushGuardianDeliveries(CHILD));
    now += 60_000;
  }
  assert.ok(sent >= 6 && sent <= 9, `61 pulls in an hour sent the same package ${sent} times, not once a minute`);
  assert.equal(await handedOut(() => flushGuardianDeliveries(CHILD)), 0, "inside the gap: held");
  assert.equal(enqueueGuardianDelivery(CHILD, KEY, note()), true);
  assert.equal(await handedOut(() => flushGuardianDeliveries(CHILD)), 1, "a new package goes at once");
  Date.now = realNow;
  console.log(`ok 4 — minute pulls for an hour: ${sent} sends of one package`);
}
