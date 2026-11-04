// 4011h — a circle group's end runs on the core (card 6 6.141 part 4h for card
// 11): `group-membership-ended.ts` and `group-teardown.ts` are the adapters.
// This drives the real adapters over the real core and the real group store.
//
//   1 taken out: the mark and my entry go as one step — my membership has ended
//   2 a member removing a group announces first, while the member list still stands
//   3 one already taken out announces nothing
//   4 the group's drafts go, another group's stay
//
// MUTANT (tests/mutants/tests/circle-end-adapter.smoke.mjs.patch):
// the adapter never carries out the plan's `announce` → ✗ 2.
//
// Lauf: npx tsx tests/circle-end-adapter.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB().indexedDB;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const gm = await import("../src/app/lib/menschen-group-members.ts");
const ended = await import("../src/app/lib/group-membership-ended.ts");
const td = await import("../src/app/lib/group-teardown.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const ME = "me-device";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich", createdAt: "2026-01-01T00:00:00.000Z" }));
const m = (id, role = "member") => ({ deviceId: id, displayName: id, role, joinedAt: "2026-10-01T00:00:00.000Z" });
const group = (id) => {
  gm.saveGroupMeta({ id, name: id, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-02T00:00:00.000Z" });
  gm.saveGroupMembers(id, [m("owner", "owner"), m(ME), m("o2")]);
};

group("g-out");
ended.endMyGroupMembership("g-out", ME);
ok(ended.groupMembershipEnded("g-out") && !gm.loadGroupMembers("g-out").some((x) => x.deviceId === ME), "1: taken out as one step — ended");

group("g-leave");
store.set("aregoland_draft:chat:g-leave", JSON.stringify({ text: "a" }));
store.set("aregoland_draft:chat:g-keep", JSON.stringify({ text: "b" }));
let seen = null;
td.removeGroupForMe("g-leave", () => { seen = gm.loadGroupMembers("g-leave").length; });
ok(seen === 3 && gm.loadGroupMeta("g-leave") === null, "2: announced first, while the list still stood", JSON.stringify({ seen }));

let told = false;
td.removeGroupForMe("g-out", () => { told = true; });
ok(!told && gm.loadGroupMeta("g-out") === null, "3: taken out before — nobody to tell");

ok(!store.has("aregoland_draft:chat:g-leave") && store.has("aregoland_draft:chat:g-keep"), "4: the group's drafts go, another group's stay");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
process.exit(0);
