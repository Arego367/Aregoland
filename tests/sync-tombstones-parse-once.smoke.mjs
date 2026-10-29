// Smoke 3644 — a check against the deletion notes does not parse all of them each time.
//
// The notes are one stored key of up to a million characters. Every
// `tombstonedAt` / `isResurrection` parsed the whole of it, and the sync runs
// them once per item over a whole pot (`pruneTombstonedLocals`,
// `announcePotChanges`, each snapshot merge). On the elternteil iPhone the
// page's main thread stayed busy and its memory grew to ~0.7 GB until iOS
// ended it, every few minutes.
//
// Checked:
//   1. a thousand checks against an unchanged store parse it once [core]
//   2. a change in the store is seen at once (no stale answer)
//   3. a note that is already there, and a snapshot with nothing new, write nothing
//   4. a new note and a new snapshot note are written and read back
//   5. (3796f) a thousand new notes parse the store once — the writer changes
//      the view, not a parsed copy (kind/grosseltern: 1240–1340 parses of
//      ~113k in a start minute, one per removed delivery order) [core]
//   6. (4030) many notes of one removal go into the store in ONE write
//      (freund: 368 writes of ~190k in a minute of receipts) [core]
//
// Run: npx tsx tests/sync-tombstones-parse-once.smoke.mjs

const store = new Map();
let writes = 0;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { writes++; store.set(k, String(v)); },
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

const { markTombstone, markTombstones, tombstonedAt, isResurrection, mergeTombstones } = await import("../src/app/lib/device-sync-tombstones.ts");
// 3996b: the notes are parsed in the core's account card (part `sync`), which
// counts its own parses; a check counts both, the web's and the core's.
const { queryCard, CoreCard } = await import("../src/app/lib/core/app-core.ts");
const coreParses = () => queryCard(CoreCard.Account, { sync: { q: "tombstoneParses" } });
const KEY = "aregoland_sync_tombstones";
const now = Date.now();

const big = { cal_event: {} };
for (let i = 0; i < 5000; i++) big.cal_event[`ev-${i}`] = now - i;
store.set(KEY, JSON.stringify(big));

// Count parses of the big store text.
const realParse = JSON.parse;
let bigParses = 0;
const coreBase = { at: coreParses() };
const parses = () => bigParses + coreParses() - coreBase.at;
const resetParses = () => { bigParses = 0; coreBase.at = coreParses(); };
JSON.parse = function (text, ...rest) { if (typeof text === "string" && text.length > 50_000) bigParses++; return realParse.call(this, text, ...rest); };

// 1
let hits = 0;
for (let i = 0; i < 1000; i++) if (isResurrection("cal_event", `ev-${i}`, now - 10_000)) hits++;
ok(hits === 1000, "every note is found");
ok(parses() === 1, `a thousand checks parse the store once (${parses()}) [core]`);

// 2
const changed = realParse(store.get(KEY));
changed.cal_event["ev-new"] = now;
store.set(KEY, JSON.stringify(changed));
ok(tombstonedAt("cal_event", "ev-new") === now, "a changed store is read anew");

// 3
writes = 0;
markTombstone("cal_event", "ev-1", now - 5);
ok(writes === 0, "an older or equal note for an existing one writes nothing");
mergeTombstones({ cal_event: { "ev-2": now - 10 } });
ok(writes === 0, "a snapshot with nothing new writes nothing");

// 4
markTombstone("cal_event", "ev-fresh", now);
ok(writes === 1 && tombstonedAt("cal_event", "ev-fresh") === now, "a new note is written and read back");
const eff = mergeTombstones({ cal_event: { "ev-remote": now - 1 } });
ok(writes === 2 && eff.cal_event?.["ev-remote"] === now - 1 && tombstonedAt("cal_event", "ev-remote") === now - 1, "a new snapshot note is written and read back");
ok(realParse(store.get(KEY)).cal_event["ev-remote"] === now - 1, "and it stands in the store");

// 5
resetParses();
writes = 0;
for (let i = 0; i < 1000; i++) markTombstone("delivery_order", `ord-${i}`, now);
ok(writes === 1000 && parses() === 0, `a thousand new notes write each and parse the store not once more (${parses()}) [core]`);
ok(tombstonedAt("delivery_order", "ord-999") === now && realParse(store.get(KEY)).delivery_order["ord-0"] === now
  && realParse(store.get(KEY)).cal_event["ev-remote"] === now - 1, "they stand in the store with the older notes");
store.set(KEY, JSON.stringify({ cal_event: { "ev-other": now } }));
markTombstone("cal_event", "ev-after", now);
const after = realParse(store.get(KEY)).cal_event;
ok(after["ev-other"] === now && after["ev-after"] === now && !after["ev-1"], "a store changed by another hand is written on, not the old view");

// 6
writes = 0;
resetParses();
const many = Array.from({ length: 400 }, (_, i) => `batch-${i}`);
markTombstones("delivery_order", many, now);
ok(writes === 1 && parses() === 0, `400 notes of one removal are one write (${writes}) [core]`);
ok(many.every((id) => tombstonedAt("delivery_order", id) === now) && realParse(store.get(KEY)).delivery_order["batch-399"] === now
  && realParse(store.get(KEY)).cal_event["ev-after"] === now, "they stand in the store beside the others");
writes = 0;
markTombstones("delivery_order", many, now - 1);
markTombstones("delivery_order", [], now);
ok(writes === 0, "notes that stand already, or none at all, write nothing");

JSON.parse = realParse;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
