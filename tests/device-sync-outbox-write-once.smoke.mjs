// Smoke 3718 — a burst of own changes writes the device-sync outbox once.
//
// The page-load measuring named it on elternteil2 (Android): after a start
// ~230 own changes and receipts a minute, each writing the whole outbox anew
// (~110k characters, 26M a minute, the page blocked a quarter of the time).
// Now the outbox is written a moment later, once for the burst; every read
// sees it at once; the page going away writes at once; a store emptied or
// changed under the wait is never written over.
//
// Runs as:  npx tsx tests/device-sync-outbox-write-once.smoke.mjs
const store = new Map();
const sets = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { sets.set(k, (sets.get(k) ?? 0) + 1); store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const listeners = new Map();
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { visibilityState: "visible" };
globalThis.addEventListener = (type, fn) => { (listeners.get(type) ?? listeners.set(type, []).get(type)).push(fn); };
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

const KEY = "aregoland_device_sync_outbox";
const o = await import("../src/app/lib/device-sync-outbox.ts");
const ev = (i) => ({ type: "sync_change", pot: "smoke3718", op: "upsert", id: `e${i}`, item: { pad: "y".repeat(500) } });
const writes = () => sets.get(KEY) ?? 0;
const stored = () => JSON.parse(store.get(KEY) ?? "[]");

// ── an empty outbox takes its first change at once ──────────────────────────
o.enqueueDeviceSyncOutbox(ev(0), "o0", 1);
ok(writes() === 1 && stored().length === 1, "the first change into an empty outbox is stored at once");

// ── a burst: no write yet, every read sees it ───────────────────────────────
sets.clear();
for (let i = 1; i <= 200; i++) o.enqueueDeviceSyncOutbox(ev(i), `o${i}`, 1);
for (let i = 1; i <= 30; i++) o.removeDeviceSyncOutbox(`o${i}`);
ok(writes() === 0, `200 changes and 30 receipts write the outbox ${writes()}× before the wait [core]`);
const mem = o.loadDeviceSyncOutbox();
ok(mem.length === 170 && !mem.some((i) => i.id === "o1") && mem.some((i) => i.id === "o200"), `every read sees the burst at once (${mem.length})`);

// ── the wait ends: one write with everything ────────────────────────────────
await new Promise((r) => setTimeout(r, o.OUTBOX_SAVE_DELAY_MS + 300));
ok(writes() === 1, `after the wait the outbox is written once (${writes()}×)`);
ok(stored().length === 170 && stored().some((i) => i.id === "o200"), "and the store holds the burst");

// ── the page going away writes at once ──────────────────────────────────────
o.enqueueDeviceSyncOutbox(ev(500), "late", 1);
ok(!store.get(KEY).includes("late"), "a new change waits");
for (const fn of listeners.get("pagehide") ?? []) fn();
ok(store.get(KEY).includes("late"), "pagehide writes the waiting outbox at once");
o.enqueueDeviceSyncOutbox(ev(501), "hidden", 1);
document.visibilityState = "hidden";
for (const fn of listeners.get("visibilitychange") ?? []) fn();
document.visibilityState = "visible";
ok(store.get(KEY).includes("hidden"), "going to the background writes it at once");

// ── an emptied store (account wiped) is not written back ────────────────────
o.enqueueDeviceSyncOutbox(ev(600), "beforeWipe", 1);
localStorage.clear();
ok(o.loadDeviceSyncOutbox().length === 0, "after the store was emptied the outbox reads empty");
o.flushDeviceSyncOutbox();
ok(!store.has(KEY), "and the old outbox is not written back");
o.enqueueDeviceSyncOutbox(ev(601), "afterWipe", 1);
ok(stored().length === 1 && stored()[0].id === "afterWipe", "the next change starts a fresh outbox");

// ── a stand changed from outside inside the wait wins ───────────────────────
o.enqueueDeviceSyncOutbox(ev(700), "waits", 1);
const newer = JSON.stringify([{ id: "x", key: "k", queuedAt: 1, event: ev(9) }]);
store.set(KEY, newer);
o.flushDeviceSyncOutbox();
ok(store.get(KEY) === newer, "an outbox changed under the wait is not overwritten by it");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
