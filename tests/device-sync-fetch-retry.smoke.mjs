// 2943cj / 3006a — a pending way-back fetch („Holen") is asked again on the
// heal tick, and a start right after a stop runs anew (device-sync.ts).
//
// Before 2943cj the way back asked its siblings once (`resumeAfterRestoreChoice`).
// An answer lost on the line was never asked for again: the rows said „wird
// geholt" and nothing came. Now `periodicHeal` keeps the siblings awake and
// asks every reachable one again — at most every FETCH_RETRY_MS (90 s), since
// each answer is a full state — until an answer ends the fetch.
// Second piece of the same commit: `stop()` drops the running start handle, so
// a `start()` right after a stop does not join the old run (which gives up on
// the bumped generation) and leave the manager stopped.
//
// HOLDS (the real DeviceSyncManager singleton; mesh, wake and request stubbed
// on the instance; clock faked):
//   F1  anchor: no fetch pending, nothing to deliver → the heal tick neither
//       wakes nor asks
//   F2  fetch pending → the heal tick wakes the own devices
//   F3  … and asks EVERY reachable sibling for its state again
//   F4  30 s later (next tick) it wakes again but does not ask again (90 s bound)
//   F5  at 90 s it asks every sibling again
//   F6  an answer ends the fetch (completeRestore) → no more wake, no more asks
//   F7  the immediate ask after the choice (`resumeAfterRestoreChoice`) starts
//       the 90 s bound anew — the next tick does not ask twice
//   F8  anchor: two starts while one runs share one run
//   F9  a start right after stop() is a new run, not the dropped one
//
// Runs as:  npx tsx tests/device-sync-fetch-retry.smoke.mjs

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
const { beginRestoreChoice, saveRestoreChoice, completeRestore, widenRestoreChoice, heldBackGroupIds, isRestoreFetchPending } =
  await import("../src/app/lib/restore-choice.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// ── fake clock ──────────────────────────────────────────────────────────────
let clock = Date.now();
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [clock])); }
  static now() { return clock; }
};

// ── the real manager, its outward edges stubbed on the instance ─────────────
const m = getDeviceSync();
let wakes = 0;
let asks = [];
m.maybeReseed = () => {};
m.wakeOwnDevices = () => { wakes++; };
m.requestSnapshotFrom = (peerId) => { asks.push(peerId); };
m.stopped = false;
m.needsInitialSnapshot = false;
m.mesh = { nudgeAll() {}, reachablePeerIds: () => ["peer-b", "peer-c"], sendTo: () => true };
const heal = () => { wakes = 0; asks = []; m.periodicHeal(); };

// ── F1: nothing pending ─────────────────────────────────────────────────────
heal();
ok(wakes === 0 && asks.length === 0, `F1 anchor: nothing pending → no wake, no ask (wakes ${wakes}, asks ${asks.length})`);

// ── F2–F5: the way back is pending ──────────────────────────────────────────
beginRestoreChoice();
saveRestoreChoice([], null);
completeRestore();
widenRestoreChoice(heldBackGroupIds(), null);
ok(isRestoreFetchPending(), "F2 anchor: „Holen“ after „Nichts zurückholen“ leaves a fetch pending");
clock += 120_000;
heal();
ok(wakes === 1, `F2 a pending fetch wakes the own devices on the heal tick (${wakes})`);
ok(asks.length === 2 && asks.includes("peer-b") && asks.includes("peer-c"),
  `F3 … and asks every reachable sibling again (${JSON.stringify(asks)})`);
clock += 30_000;
heal();
ok(wakes === 1, `F4 30 s later the tick wakes again (${wakes})`);
ok(asks.length === 0, `F4 … but does not ask again inside 90 s (${asks.length})`);
clock += 30_000;
heal();
ok(asks.length === 0, `F4 … nor at 60 s (${asks.length})`);
clock += 30_000;
heal();
ok(asks.length === 2, `F5 at 90 s it asks every sibling again (${asks.length})`);

// ── F6: an answer ends the fetch ────────────────────────────────────────────
completeRestore();
ok(!isRestoreFetchPending(), "F6 anchor: the fetch is over");
clock += 120_000;
heal();
ok(wakes === 0 && asks.length === 0, `F6 after the answer no wake and no ask (wakes ${wakes}, asks ${asks.length})`);

// ── F7: the ask right after the choice starts the bound ─────────────────────
widenRestoreChoice(heldBackGroupIds().length ? heldBackGroupIds() : ["people"], null);
ok(isRestoreFetchPending(), "F7 anchor: a new fetch is pending");
clock += 300_000;
asks = [];
m.resumeAfterRestoreChoice();
ok(asks.length === 2, `F7 anchor: the choice asks every sibling at once (${asks.length})`);
clock += 30_000;
heal();
ok(asks.length === 0, `F7 the next tick does not ask a second time (${asks.length})`);
completeRestore();

// ── F8/F9: start after stop ─────────────────────────────────────────────────
m.mesh = null;
m.stopped = true;
let runs = 0;
m.startOnce = () => { runs++; return new Promise(() => {}); };
const a = m.start();
const b = m.start();
ok(runs === 1 && a === b, `F8 anchor: two starts while one runs share it (runs ${runs})`);
m.stop();
const c = m.start();
ok(runs === 2 && c !== a, `F9 a start right after stop() is a new run (runs ${runs})`);
m.stop();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
