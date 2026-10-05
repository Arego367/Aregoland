// 2942ab — what was loaded under the old level goes when the level changes.
//
// `saveFsk` runs every purge registered with `registerFskPurge` when the STORED
// level changes (a drop, and a raise too: a house level is a set with gaps).
// Checked here:
//   • a purge runs once when it registers (covers a change before the module loaded);
//   • a drop 16 → 6 runs it, and it sees the NEW level in loadFsk();
//   • a write that keeps the level (same level, other fields) does not run it;
//   • a raise runs it;
//   • one throwing / rejecting purge does not keep the others from running;
//   • the unregister function removes it; a second register under a name replaces the first;
//   • a stricter write that ends with the record dropped (full store) purges too (2942aj).
//
// Runs as:  npx tsx tests/fsk-purge-hook.smoke.mjs

const store = new Map();
let refuseWrites = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuseWrites) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.Event = globalThis.Event || class { constructor(t) { this.type = t; } };
globalThis.dispatchEvent = () => true;
globalThis.console.warn = () => {}; // the failing purges below are expected

const { saveFsk, loadFsk, registerFskPurge } = await import("../src/app/auth/fsk.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const at = (level) => ({ level, verified: true, verifiedAt: "2026-10-05T00:00:00.000Z", method: "eudi", eudiHash: "h" });
const flush = () => new Promise((r) => setTimeout(r, 0));

saveFsk(at(16));

// A stored "house" store: a purge removes what the current level does not admit.
const houses = [{ id: "a", fsk: 0 }, { id: "b", fsk: 16 }];
let runs = 0;
const seen = [];
const off = registerFskPurge("houses", () => {
  runs++;
  const level = loadFsk()?.level ?? 0;
  seen.push(level);
  for (let i = houses.length - 1; i >= 0; i--) if (houses[i].fsk > level) houses.splice(i, 1);
});
ok(runs === 1, "runs once on register");
ok(houses.length === 2, "nothing above 16 → nothing removed");

let otherRuns = 0;
registerFskPurge("throws", () => { throw new Error("boom"); });
registerFskPurge("rejects", () => Promise.reject(new Error("boom")));
registerFskPurge("other", () => { otherRuns++; });
const otherBase = otherRuns;
const runsBase = runs;

saveFsk(at(6));
await flush();
ok(runs === runsBase + 1, "drop 16 → 6 runs the purge");
ok(seen.at(-1) === 6, "the purge reads the new level");
ok(houses.length === 1 && houses[0].id === "a", "the FSK-16 house is gone from storage, not just hidden");
ok(otherRuns === otherBase + 1, "a throwing and a rejecting purge do not stop the others");

saveFsk({ ...at(6), verifiedAt: "2026-10-06T00:00:00.000Z" });
ok(runs === runsBase + 1, "same level rewritten → no purge");

saveFsk(at(12));
ok(runs === runsBase + 2, "a raise runs the purge too");

off();
saveFsk(at(0));
ok(runs === runsBase + 2, "unregistered → no longer runs");

let first = 0, second = 0;
registerFskPurge("dup", () => { first++; });
registerFskPurge("dup", () => { second++; });
saveFsk(at(6));
ok(first === 1 && second === 2, "a second register under a name replaces the first");

// 2942aj: a stricter write on a full store drops the record (no record = 0) —
// that is a drop as well and must purge.
let fullRuns = 0;
registerFskPurge("full", () => { fullRuns++; });
saveFsk(at(16));
const fullBase = fullRuns;
refuseWrites = true;
saveFsk(at(6));
refuseWrites = false;
ok(loadFsk() === null, "full store: the stricter write ends with the record dropped");
ok(fullRuns === fullBase + 1, "… and the purge runs (the level that counts fell to 0)");

if (failed) { console.error(`\n${failed} red`); process.exit(1); }
console.log("\nall green");
