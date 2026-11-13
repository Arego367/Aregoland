// 4860: the test loop closes a house every round and the death book has no
// cap, so a long-running test device filled its 5 MiB store. The scenarios
// forget the death of a test house they closed themselves — only once nothing
// more hangs on it. This drives `tidyTestDeaths` over the real core.
//
//   1 a closed test house, all delivered, torn down, on the guard → forgotten
//   2 a member still owed the death → kept
//   3 not on the re-creation guard yet → kept (the guard must refuse a late sync first)
//   4 server teardown still owed → kept
//   5 still in the house list → kept
//   6 a real house (no test name) → kept; not closed here → kept
//   7 the damaged-book field stays
//
// MUTANT (tests/mutants/tests/testmode-death-tidy.smoke.mjs.patch): the
// tidy forgets a death still owed to a member → ✗ 2.
//
// Runs as:  npx tsx tests/testmode-death-tidy.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { tidyTestDeaths } = await import("../src/app/lib/testmode/death-tidy.ts");
const { testHouseName, newNonce } = await import("../src/app/lib/testmode/test-text.ts");
const sd = await import("../src/app/lib/space-death.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const death = (id) => ({ v: 1, space_id: id, founder_id: "me", died_at: 1, founder_identity_public_key_jwk: {}, founder_account_key_jwk: {}, founder_account_key_cert: "c", account_signature: "s" });
const test = testHouseName(newNonce());
const rec = (id, extra = {}) => ({ death: death(id), forwardedAt: "2026-11-13T00:00:00.000Z", closedName: test, closedHere: true, ...extra });
const book = {
  done: rec("done"),
  owed: rec("owed", { pending: ["other-device"] }),
  unguarded: rec("unguarded"),
  teardown: rec("teardown", { purgePending: true }),
  listed: rec("listed"),
  real: rec("real", { closedName: "Unser Haus" }),
  foreign: rec("foreign", { closedHere: undefined }),
  __damaged: "{broken",
};
store.set("aregoland_space_deaths", JSON.stringify(book));
store.set("aregoland_deleted_spaces", JSON.stringify(["done", "owed", "teardown", "listed", "real", "foreign"]));
store.set("aregoland_spaces", JSON.stringify([{ id: "listed", name: test, founderId: "me", members: [], channels: [] }]));

ok(sd.isSpaceDead("done"), "before: the closed test house is dead");
const gone = tidyTestDeaths();
const after = JSON.parse(store.get("aregoland_space_deaths"));
ok(gone === 1 && !("done" in after), "1 a delivered, torn down, guarded test house is forgotten", `gone=${gone} keys=${Object.keys(after)}`);
ok("owed" in after, "2 a member still owed the death keeps it");
ok("unguarded" in after, "3 a house not on the re-creation guard keeps it");
ok("teardown" in after, "4 an owed server teardown keeps it");
ok("listed" in after, "5 a house still in the list keeps it");
ok("real" in after && "foreign" in after, "6 a real house and one not closed here keep theirs");
ok(after.__damaged === "{broken", "7 the damaged-book field stays");
ok(!sd.isSpaceDead("done") && sd.isSpaceDead("owed"), "the read cache follows the new book");
ok(tidyTestDeaths() === 0, "a second round forgets nothing more");

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
