// Smoke 3660 — a burst of own changes writes the sync history once, and the
// device-sync outbox is parsed only when its text changed.
//
// The test devices' page-load measuring named both keys on kind2 (Linux):
// after every start ~240 changes a minute (the delivery queue's attempt
// counters travel), each writing the whole history (~390k characters) and
// parsing the whole outbox — 94M characters written a minute, blocks of 4 s.
// Now the history is written a moment later, once for the burst; the page
// going away writes it at once; an emptied store (account wiped) is never
// written back.
//
// 5749: the condensed change times (`aregoland_sync_history_condensed`,
// ~330 KB on a long-used device) ride the same write: a boot catch-up that
// stands thousands of rows again used to rewrite that whole text per row
// (chrome-laptop page-load red: 272 writes, 89 MB in 60 s).
//
// Runs as:  npx tsx tests/sync-history-write-once.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = (type, fn) => { (listeners.get(type) ?? listeners.set(type, []).get(type)).push(fn); };
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

const HISTORY = "aregoland_sync_history_v1";
const CONDENSED = "aregoland_sync_history_condensed";
/** FNV-1a 32 over the UTF-16 units, base 36 — the condensed store's member name. */
const fnv = (key) => { let h = 0x811c9dc5; for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const engine = await import("../src/app/lib/sync-engine.ts");
const outbox = await import("../src/app/lib/device-sync-outbox.ts");

const POT = "smoke3660";
engine.registerJsonArrayPot({ pot: POT, storageKey: "aregoland_smoke3660" });
// Like the app: the place writes locally, then `syncUpsert` announces it.
const upsert = (id) => {
  const it = { id, updatedAt: new Date().toISOString(), pad: "x".repeat(300) };
  const all = JSON.parse(localStorage.getItem("aregoland_smoke3660") ?? "[]").filter((x) => x.id !== id);
  localStorage.setItem("aregoland_smoke3660", JSON.stringify([...all, it]));
  engine.syncUpsert(POT, it);
};

// The device had condensed traces of the entries a catch-up stands again.
{
  const at = {};
  for (let i = 0; i < 200; i++) at[fnv(`smoke3660\u0000i${i}`)] = "1";
  for (let i = 0; i < 2000; i++) at[`other${i}`] = "1";
  store.set(CONDENSED, JSON.stringify({ at, floor: 0 }));
}

// ── a burst of 200 changes: no history write yet, every reader sees them ────
const before = sets.get(HISTORY) ?? 0;
for (let i = 0; i < 200; i++) upsert(`i${i}`);
ok((sets.get(HISTORY) ?? 0) - before === 0, `200 changes in one burst write the history ${(sets.get(HISTORY) ?? 0) - before}× before the wait [core]`);
ok((sets.get(CONDENSED) ?? 0) === 0, `and the condensed times are not rewritten per row either (${sets.get(CONDENSED) ?? 0}×) [core, 5749]`);
ok(engine.exportChangesSince(null).changes.filter((c) => c.pot === POT).length === 200, "the history in memory has all 200 at once");

// ── the wait ends: one write with everything ─────────────────────────────────
await new Promise((r) => setTimeout(r, 2300));
ok((sets.get(HISTORY) ?? 0) - before === 1, `after the wait the history is written once (${(sets.get(HISTORY) ?? 0) - before}×)`);
ok(Object.keys(JSON.parse(store.get(HISTORY)).entries).filter((k) => k.startsWith(POT)).length === 200, "and the stored history holds all 200");
ok((sets.get(CONDENSED) ?? 0) === 1, `200 rows standing again rewrite the condensed times once, with the flush (${sets.get(CONDENSED) ?? 0}×) [core, 5749]`);
{
  const at = JSON.parse(store.get(CONDENSED)).at;
  ok(!(fnv(`smoke3660\u0000i0`) in at) && !(fnv(`smoke3660\u0000i199`) in at) && "other0" in at, "the written condensed times lost exactly the 200 traces");
}

// ── the page going away writes at once ───────────────────────────────────────
upsert("late");
ok(!store.get(HISTORY).includes("late"), "a new change waits");
for (const fn of listeners.get("pagehide") ?? []) fn();
ok(store.get(HISTORY).includes("late"), "pagehide writes the waiting history at once");

// ── an emptied store is not written back ─────────────────────────────────────
upsert("beforeWipe");
localStorage.clear();
engine.flushSyncHistory();
ok(store.get(HISTORY) === undefined, "after the store was emptied the old history is not written back");
upsert("afterWipe");
engine.flushSyncHistory();
const fresh = JSON.parse(store.get(HISTORY) ?? "{\"entries\":{}}");
ok(Object.keys(fresh.entries).length === 1 && Object.keys(fresh.entries)[0].endsWith("afterWipe"), "the next change starts a fresh history");

// ── outbox: parsed only when its text changed ────────────────────────────────
const items = [];
for (let i = 0; i < 200; i++) items.push({ id: `o${i}`, key: `k${i}`, queuedAt: 1, event: { type: "sync_change", pot: POT, op: "upsert", id: `o${i}`, item: { pad: "y".repeat(600) } } });
store.set("aregoland_device_sync_outbox", JSON.stringify(items));
const realParse = JSON.parse;
let bigParses = 0;
JSON.parse = function (text, ...rest) { if (typeof text === "string" && text.length > 100_000) bigParses++; return realParse.call(this, text, ...rest); };
let seen = 0;
for (let i = 0; i < 100; i++) seen += outbox.loadDeviceSyncOutbox().length;
JSON.parse = realParse;
ok(seen === 100 * 200, "every outbox read finds its entries");
// 3996d: the outbox lives in the core; the first read crosses the border once
// (the answer) and is read once (the list) — every further unchanged read
// gets „same" and parses nothing (attack_account_outbox.rs holds that rule).
ok(bigParses <= 2, `100 reads of an unchanged outbox parse it only on the first read (${bigParses})`);
const a = outbox.loadDeviceSyncOutbox();
a.push({ fake: true });
ok(outbox.loadDeviceSyncOutbox().length === 200, "a caller changing its array does not change the next read");
outbox.removeDeviceSyncOutbox("o0");
ok(outbox.loadDeviceSyncOutbox().length === 199 && !outbox.loadDeviceSyncOutbox().some((i) => i.id === "o0"), "a removal is seen at once");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
