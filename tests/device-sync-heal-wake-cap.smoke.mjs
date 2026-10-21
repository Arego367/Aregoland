// 3491 — the heal tick's sync wake-ups end with the sibling's absence
// (device-sync.ts `wakeOwnDevices({ heal: true })`).
//
// THE FINDING (diagnose #89/#87, 20.10.): two outbox entries waited on the
// Windows app; its heal tick woke the Android sibling every 30 s for 35 min.
// Each wake-up thawed the phone for 45 s and never brought the line up — the
// entries were taken only when the phone was opened by hand.
//
// HOLDS (the real DeviceSyncManager singleton; fetch and clock faked, the
// real sendSyncWakeup signs with a real P-256 key):
//   H1  a pending outbox wakes an unreached sibling on the heal tick, but the
//       pause doubles: over two hours of 30-s ticks it gets HEAL_WAKES (10)
//       wake-ups, not 240
//   H2  after that, ticks for the rest of the day send none
//   H3  a meeting (`onPeerReachable`) starts the count over
//   H4  anchor: the app's own causes (foreground) still wake a capped sibling
//
// Runs as:  npx tsx tests/device-sync-heal-wake-cap.smoke.mjs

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
let clock = Date.parse("2026-10-20T10:00:00Z");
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

const tick = async (ms) => {
  const end = clock + ms;
  while (clock < end) {
    clock += 30_000;
    resetSyncWakeupForTests(); // the per-target 15-s throttle of the POST itself is not under test
    m.periodicHeal();
    await flush();
  }
};

// ── H1/H2 ───────────────────────────────────────────────────────────────────
await tick(2 * 3600_000);
const twoHours = posts.length;
ok(twoHours <= 10 && twoHours >= 6, `H1 two hours of heal ticks: ${twoHours} wake-ups, not 240`);
await tick(22 * 3600_000);
ok(posts.length === 10, `H2 the rest of the day adds none past the cap (${posts.length} in total)`);

// ── H3 ──────────────────────────────────────────────────────────────────────
m.onPeerReachable("dev-b");
await tick(60_000);
ok(posts.length === 11, `H3 a meeting starts the count over (${posts.length})`);

// ── H4 ──────────────────────────────────────────────────────────────────────
for (let i = 0; i < 40; i++) { clock += 30_000; m.periodicHeal(); }
await flush();
const before = posts.length;
clock += 30_000;
resetSyncWakeupForTests();
m.onResume();
await flush();
ok(posts.length === before + 1, `H4 anchor: the foreground still wakes it (${posts.length - before})`);

m.stopped = true;
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
