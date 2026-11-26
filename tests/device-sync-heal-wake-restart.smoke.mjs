// 5308 — the heal tick's wake count survives a start of the sender
// (device-sync.ts `wakeOwnDevices({ heal: true })`, key aregoland_device_sync_heal_wakes).
//
// THE FINDING (Support #307 / report 308, 24.11.): the PC app's web part
// reloads on every update. The heal count (3491) lived in memory only, so each
// start began the doubling curve again at 30 s: two siblings got a push at
// 30 s, 1, 2, 4, 8 … min after each start.
//
// HOLDS (the real DeviceSyncManager singleton; fetch, clock and storage faked):
//   H1  a start right after three heal wake-ups does not knock again at once —
//       the pause runs on from the last wake-up before the start
//   H2  ten starts over a day together stay at HEAL_WAKES (10) wake-ups
//   H3  a meeting (`onPeerReachable`) clears the kept count, a start after it
//       begins at 30 s again
//   H4  a kept count older than the keep window (7 days) is forgotten
//
// Runs as:  npx tsx tests/device-sync-heal-wake-restart.smoke.mjs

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

const posts = [];
globalThis.fetch = async (url, init) => {
  if (String(url).includes("/push/sync-wakeup")) posts.push(JSON.parse(init.body));
  return { ok: true, status: 200, json: async () => ({}) };
};
let clock = Date.parse("2026-11-24T12:31:00Z");
Date.now = () => clock;
const flush = () => new Promise((r) => setTimeout(r, 5));

const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const { enqueueDeviceSyncOutbox } = await import("../src/app/lib/device-sync-outbox.ts");
const { resetSyncWakeupForTests } = await import("../src/app/lib/signal/push-wakeup.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const m = getDeviceSync();
m.identity = {
  deviceId: "dev-a",
  keyType: "jwk",
  privateKeyJwk: await crypto.subtle.exportKey("jwk", kp.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey("jwk", kp.publicKey),
};
m.knownDevices = new Set(["dev-a", "dev-b"]);
m.maybeReseed = () => {};
m.stopped = false;
m.needsInitialSnapshot = false;
m.mesh = { nudgeAll() {}, reachablePeerIds: () => [], sendTo: () => true };
enqueueDeviceSyncOutbox({ type: "sync_change", pot: "account_device", id: "x", payload: {} }, "h1", clock);

/** A new start of the app: everything in memory is gone, the device storage stays. */
const restart = () => {
  m.healWakes = null;
  m.wakeAtByTarget = new Map();
  m.wakeSentAt = [];
};
const tick = async (ms) => {
  const end = clock + ms;
  while (clock < end) {
    clock += 30_000;
    resetSyncWakeupForTests(); // the per-target 15-s throttle of the POST itself is not under test
    m.periodicHeal();
    await flush();
  }
};

// ── H1 ──────────────────────────────────────────────────────────────────────
await tick(4 * 60_000); // 30 s, 1 min, 2 min → three wake-ups, next pause 4 min
const first = posts.length;
restart();
await tick(2 * 60_000);
ok(first === 3 && posts.length === first, `H1 a start does not knock at once (${first} before, ${posts.length - first} in 2 min after)`);

// ── H2 ──────────────────────────────────────────────────────────────────────
for (let i = 0; i < 10; i++) { restart(); await tick(2.4 * 3600_000); }
ok(posts.length === 10, `H2 ten starts over a day: ${posts.length} wake-ups in total, cap 10`);

// ── H3 ──────────────────────────────────────────────────────────────────────
m.onPeerReachable("dev-b");
ok(!JSON.parse(store.get("aregoland_device_sync_heal_wakes") ?? "{}")["dev-b"], "H3 a meeting clears the kept count");
restart();
await tick(30_000);
ok(posts.length === 11, `H3 a start after the meeting begins again (${posts.length})`);

// ── H4 ──────────────────────────────────────────────────────────────────────
await tick(24 * 3600_000); // capped again
const capped = posts.length;
clock += 8 * 24 * 3600_000;
restart();
await tick(30_000);
ok(capped === 20 && posts.length === capped + 1, `H4 a count past the keep window is forgotten (${capped} → ${posts.length})`);

m.stopped = true;
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
