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
const { enqueueGuardianDelivery, flushGuardianDeliveries, loadGuardianDeliveries } = await import("../src/app/lib/guardian-delivery-outbox.ts");
setProbeEnabled("guardian", true);

/** How many packages the outbox handed out in `fn` — read off its own probe line. */
const handedOut = async (fn) => {
  clearProbe("guardian");
  await fn();
  return getProbeText("guardian", "t").split("\n").filter((l) => l.includes("handed_to_relay")).length;
};

const CHILD = "child-device-a";
// A calendar revoke: without a signature the self-check leaves it held (it is
// not pruned) and it keeps being tried — the plainest package to count.
const revoke = () => ({ type: "child_calendar_sub_revoked", space_id: "space-1", timestamp: new Date().toISOString() });
assert.equal(enqueueGuardianDelivery(CHILD, "calendar:space-1", revoke()), true);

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
assert.equal(enqueueGuardianDelivery(CHILD, "calendar:space-1", revoke()), true);
assert.equal(await handedOut(() => flushGuardianDeliveries()), 1, "timed round after a new package");
console.log("ok 3 — a new package starts the count over");
