// 4011g — the farewell's plan and clearing a house run on the core (card 6
// 6.141 part 4g): `space-farewell.ts` and `space-purge.ts` are the adapters.
// This drives the real adapters over the real core.
//
//   1 the farewell's plan: my membership without me, my tombstone, the others as recipients
//   2 a purge takes the house's stores — channels from its state, maps, keys, lists
//   3 …and leaves the other house's entries standing
//   4 the re-creation guard holds the house; allowSpaceAgain releases it
//
// MUTANT (tests/mutants/tests/house-purge-adapter.smoke.mjs.patch):
// the adapter lays down no drops of the plan → ✗ 2.
//
// Lauf: npx tsx tests/house-purge-adapter.smoke.mjs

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
const { planSpaceFarewell } = await import("../src/app/lib/space-farewell.ts");
const { purgeSpaceData, allowSpaceAgain } = await import("../src/app/lib/space-purge.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const S = "space-4011g", K = "space-4011g-keep";
const m = (id, role = "member") => ({ deviceId: id, displayName: id, role, roles: [role] });

const plans = planSpaceFarewell([{ id: S, founderId: "f", members: [m("f", "founder"), m("me"), m("o")] }], "me", 1_800_000_000_000);
ok(plans.length === 1 && JSON.stringify(plans[0].recipients) === '["f","o"]' && !plans[0].space.members.some((x) => x.deviceId === "me")
  && plans[0].space.removedMembers.some((t) => t.deviceId === "me"), "1: the farewell's plan", JSON.stringify(plans));

const put = (k, v) => store.set(k, JSON.stringify(v));
put("aregoland_spaces", [{ id: S, name: "Haus", founderId: "f", members: [m("f", "founder")], channels: [{ id: `ch-global-${S}` }, { id: "ch-x" }], rooms: [{ id: "r1" }] },
  { id: K, name: "Bleibt", founderId: "f", members: [m("f", "founder")], channels: [{ id: "ch-k" }] }]);
put("aregoland_space_chats", { [`ch-global-${S}`]: [{ id: "a" }], "ch-x": [{ id: "b" }], "ch-k": [{ id: "c" }] });
put("aregoland_space_appearance", { [S]: 1, [K]: 2 });
put(`aregoland_space_tiles_${S}`, [1]);
put(`aregoland_space_tiles_${K}`, [2]);
put("aregoland_mls_welcome_pending_r1", 1);
put("aregoland_space_index_files", [{ space_id: S }, { spaceId: S }, { space_id: K }]);
store.set("aregoland_space_chats_unreadable", "{kaputt");

await purgeSpaceData(S);
const chats = JSON.parse(store.get("aregoland_space_chats") ?? "{}");
ok(!store.has(`aregoland_space_tiles_${S}`) && !store.has("aregoland_mls_welcome_pending_r1") && !chats[`ch-global-${S}`] && !chats["ch-x"]
  && !(S in JSON.parse(store.get("aregoland_space_appearance"))) && JSON.parse(store.get("aregoland_space_index_files")).length === 1,
  "2: the house's stores are cleared", JSON.stringify([...store.keys()]));
// 4617: the unreadable history copy cannot be split by channel — leaving takes it.
ok(!store.has("aregoland_space_chats_unreadable"), "2b: the unreadable history copy goes with the house", JSON.stringify([...store.keys()]));
ok(store.has(`aregoland_space_tiles_${K}`) && chats["ch-k"] && JSON.parse(store.get("aregoland_space_appearance"))[K] === 2
  && JSON.parse(store.get("aregoland_spaces")).some((s) => s.id === K), "3: the other house stays");

const guard = () => JSON.parse(store.get("aregoland_deleted_spaces") ?? "[]");
const held = guard().includes(S);
allowSpaceAgain(S);
ok(held && !guard().includes(S), "4: the guard holds the house; allowing again releases it", JSON.stringify(guard()));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
process.exit(0);
