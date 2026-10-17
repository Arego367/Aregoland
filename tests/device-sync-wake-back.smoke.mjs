// 3358 — a received sync wake-up never wakes back (device-sync.ts `nudge`).
//
// Before 3358 a `kind:'sync'` push thawed device B, B's `onNativeWakeup` ran
// `nudge()` → `wakeOwnDevices()` → a sync wake-up back to A, whose own nudge
// woke B again — a ping-pong bounded only by the 30 s per-target throttle
// (25-90 wake-ups per start in the diagnose reports 17.10., 3354b). Now a
// received sync wake-up (native push or the service worker's
// `push-device-sync`) brings the line up but sends no wake-up; the app's own
// causes (foreground, online, a pending outbox on the heal tick) still do.
//
// HOLDS (the real DeviceSyncManager singleton; mesh, wake and reseed stubbed
// on the instance):
//   W1  a native sync wake-up brings the mesh up …
//   W2  … and sends no wake-up back
//   W3  the service worker's sync wake-up sends none either
//   W4  a native wake-up of another kind does not nudge at all
//   W5  anchor: coming to the foreground still wakes the own devices
//   W6  anchor: going online still wakes the own devices
//   W7  anchor: a pending outbox on the heal tick still wakes them
//   W8  ping-pong: two siblings that answer each wake-up the way the manager
//       does stop after the first wake-up
//
// Runs as:  npx tsx tests/device-sync-wake-back.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const { enqueueDeviceSyncOutbox } = await import("../src/app/lib/device-sync-outbox.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// ── the real manager, its outward edges stubbed on the instance ─────────────
const m = getDeviceSync();
let wakes = 0;
let meshNudges = 0;
m.maybeReseed = () => {};
m.wakeOwnDevices = () => { wakes++; };
m.stopped = false;
m.needsInitialSnapshot = false;
m.mesh = { nudgeAll() { meshNudges++; }, reachablePeerIds: () => [], sendTo: () => true };
const reset = () => { wakes = 0; meshNudges = 0; };

// ── W1/W2: native sync wake-up ──────────────────────────────────────────────
reset();
m.onNativeWakeup({ detail: { _t: "wakeup", kind: "sync" } });
ok(meshNudges === 1, `W1 a native sync wake-up brings the mesh up (${meshNudges})`);
ok(wakes === 0, `W2 … and sends no wake-up back (${wakes})`);

// ── W3: service worker sync wake-up ─────────────────────────────────────────
reset();
m.onSwMessage({ data: { type: "push-device-sync" } });
ok(meshNudges === 1 && wakes === 0, `W3 the service worker's sync wake-up sends none either (mesh ${meshNudges}, wakes ${wakes})`);

// ── W4: another kind ────────────────────────────────────────────────────────
reset();
m.onNativeWakeup({ detail: { _t: "wakeup", kind: "message" } });
ok(meshNudges === 0 && wakes === 0, `W4 a wake-up of another kind does not nudge (mesh ${meshNudges}, wakes ${wakes})`);

// ── W5/W6: own causes still wake ────────────────────────────────────────────
reset();
m.onResume();
ok(wakes === 1, `W5 anchor: the foreground still wakes the own devices (${wakes})`);
reset();
m.onOnline();
ok(wakes === 1, `W6 anchor: going online still wakes the own devices (${wakes})`);

// ── W7: pending outbox on the heal tick ─────────────────────────────────────
enqueueDeviceSyncOutbox({ type: "sync_change", payload: {} }, "w7", Date.now());
reset();
m.periodicHeal();
ok(wakes === 1, `W7 anchor: a pending outbox on the heal tick still wakes them (${wakes})`);
localStorage.clear();

// ── W8: ping-pong between two siblings ──────────────────────────────────────
// Each side answers a delivered sync wake-up with the manager's own handler;
// a wake-up it sends goes to the other side.
let pushes = 0;
let inbox = [{ to: "B" }];
while (inbox.length && pushes < 50) {
  const next = inbox.shift();
  pushes++;
  m.wakeOwnDevices = () => { inbox.push({ to: next.to === "A" ? "B" : "A" }); };
  m.onNativeWakeup({ detail: { _t: "wakeup", kind: "sync" } });
}
ok(pushes === 1, `W8 two siblings stop after the first wake-up (${pushes} pushes)`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
