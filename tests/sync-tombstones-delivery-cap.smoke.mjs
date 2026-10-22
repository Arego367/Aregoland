// Smoke 3606 — deletion notes of the delivery pots stay small.
//
// Every delivered message removes its order, and each removal left a note for
// 180 days. On the elternteil test iPhone they filled 1.18 of the 2.62 million
// characters the key store holds; nothing new could be saved any more.
//
// Checked:
//   1. delivery_order keeps at most the newest 1500 notes, the newest win.
//   2. delivery_order notes go after 14 days.
//   3. delivery_intro has the same bound.
//   4. Every other pot keeps its notes 180 days and without a count bound.
//
// Run: npx tsx tests/sync-tombstones-delivery-cap.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };

const { markTombstone, tombstonedAt, mergeTombstones } = await import("../src/app/lib/device-sync-tombstones.ts");
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const notes = () => JSON.parse(store.get("aregoland_sync_tombstones") ?? "{}");

// 1
const bundle = {};
for (let i = 0; i < 2000; i++) bundle[`dev-${i}|r-${i}`] = now - DAY + i;
mergeTombstones({ delivery_order: bundle });
const kept = Object.keys(notes().delivery_order ?? {});
ok(kept.length === 1500, `1: delivery_order keeps 1500 of 2000 notes (kept ${kept.length})`);
ok(tombstonedAt("delivery_order", "dev-1999|r-1999") > 0 && tombstonedAt("delivery_order", "dev-0|r-0") === 0,
  "1: the newest stay, the oldest go");

// 2
store.clear();
markTombstone("delivery_order", "old|r", now - 15 * DAY);
markTombstone("delivery_order", "young|r", now - 13 * DAY);
ok(tombstonedAt("delivery_order", "old|r") === 0 && tombstonedAt("delivery_order", "young|r") > 0,
  "2: a delivery note goes after 14 days, a younger one stays");

// 3
store.clear();
const intro = {};
for (let i = 0; i < 1600; i++) intro[`i-${i}`] = now - i;
mergeTombstones({ delivery_intro: intro });
ok(Object.keys(notes().delivery_intro ?? {}).length === 1500, "3: delivery_intro has the same count bound");

// 4
store.clear();
const ev = {};
for (let i = 0; i < 2000; i++) ev[`ev-${i}`] = now - 100 * DAY;
mergeTombstones({ cal_event: ev });
ok(Object.keys(notes().cal_event ?? {}).length === 2000, "4: a calendar pot keeps all its notes, 100 days old");
markTombstone("cal_event", "older", now - 181 * DAY);
ok(tombstonedAt("cal_event", "older") === 0, "4: …and drops them after 180 days as before");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
