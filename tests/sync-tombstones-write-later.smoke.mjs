// Smoke 4182 — the deletion notes are written once for a burst of changes, not once per change.
//
// The kind2 PC (Linux) read 16 % blocked in a minute, one block of 9.2 s:
// 276 writes of the whole notes store (~230k characters, sealed by the vault
// each time), one per removal in a sibling's answer. Since 4182 the app's
// start switches the core to write the notes later (`holdTombstoneWrites`):
// a two-second timer writes them once, the page going away at once.
//
// Checked:
//   1. a burst of 300 notes writes nothing at once, and every one is read back [core]
//   2. the flush writes them in ONE write, all of them in the store
//   3. a clear and a snapshot merge wait too; one flush, one write
//   4. a store changed by another hand while a write waits wins (nothing written over it)
//   5. a wiped store stays wiped (the waiting notes are not written back)
//   6. the timer writes a waiting change by itself
//   7. the page going away writes at once
//
// Run: npx tsx tests/sync-tombstones-write-later.smoke.mjs

const store = new Map();
const KEY = "aregoland_sync_tombstones";
let writes = 0;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { if (k === KEY) writes++; store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const listeners = new Map();
globalThis.window = globalThis;
globalThis.addEventListener = (type, fn) => { (listeners.get(type) ?? listeners.set(type, []).get(type)).push(fn); };
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };

const T = await import("../src/app/lib/device-sync-tombstones.ts");
const now = Date.now();
const stored = () => JSON.parse(store.get(KEY) ?? "{}");

const old = { cal_event: {} };
for (let i = 0; i < 3000; i++) old.cal_event[`ev-${i}`] = now - i;
store.set(KEY, JSON.stringify(old));
T.holdTombstoneWrites();

// 1
writes = 0;
for (let i = 0; i < 300; i++) T.markTombstone("delivery_order", `ord-${i}`, now);
ok(writes === 0, `300 notes of a burst write nothing at once (${writes}) [core]`);
ok(T.tombstonedAt("delivery_order", "ord-299") === now && T.isResurrection("delivery_order", "ord-0", now - 1)
  && T.tombstonedAt("cal_event", "ev-5") === now - 5, "every waiting note is read back, beside the stored ones");

// 2
T.flushTombstones();
ok(writes === 1, `the flush writes them in one write (${writes})`);
ok(stored().delivery_order?.["ord-0"] === now && stored().delivery_order?.["ord-299"] === now && stored().cal_event["ev-2999"] === now - 2999,
  "all of them stand in the store with the older notes");
T.flushTombstones();
ok(writes === 1, "a flush with nothing waiting writes nothing");

// 3
writes = 0;
T.clearTombstone("delivery_order", "ord-1");
const eff = T.mergeTombstones({ cal_event: { "ev-remote": now - 1 } });
T.markTombstones("delivery_order", ["b1", "b2"], now);
ok(writes === 0 && eff.cal_event?.["ev-remote"] === now - 1 && T.tombstonedAt("delivery_order", "ord-1") === 0, "a clear, a merge and a batch wait too");
T.flushTombstones();
ok(writes === 1 && stored().cal_event["ev-remote"] === now - 1 && !("ord-1" in stored().delivery_order) && stored().delivery_order.b2 === now,
  "one flush writes all three");

// 4
writes = 0;
T.markTombstone("contacts", "c1", now);
store.set(KEY, JSON.stringify({ contacts: { other: now } }));
ok(T.tombstonedAt("contacts", "other") === now, "a store changed by another hand is read at once");
T.flushTombstones();
ok(writes === 0 && stored().contacts.other === now && !("c1" in stored().contacts), "and wins: the waiting note is not written over it");

// 5
T.markTombstone("contacts", "c2", now);
store.delete(KEY);
T.flushTombstones();
ok(!store.has(KEY), "a wiped store stays wiped");

// 6
writes = 0;
T.markTombstone("contacts", "c3", now);
ok(writes === 0, "a new note waits");
await new Promise((r) => setTimeout(r, T.TOMBSTONES_SAVE_DELAY_MS + 200));
ok(writes === 1 && stored().contacts?.c3 === now, "the timer writes it by itself");

// 7
writes = 0;
T.markTombstone("contacts", "c4", now);
for (const fn of listeners.get("pagehide") ?? []) fn();
ok(writes === 1 && stored().contacts?.c4 === now, "the page going away writes it at once");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
