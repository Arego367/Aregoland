// 4010aa — the founder seat's decisions run on the core (card 6 6.141 part
// 3k): `space-member-continue.ts` keeps the hand-over, the server's approval,
// the signatures and MLS. This drives the real adapter over the real core.
//
//   1 only the founder continues, never onto a member
//   2 the seats of a leaving device: the dead house is asked through the web and skipped
//   3 the house after the move: founder id, the hand-over in the chain, no old grant
//
// MUTANT (tests/mutants/tests/house-founder-seat-adapter.smoke.mjs.patch):
// the dead question is never passed on → ✗ 2 (the dead house's seat is named).
//
// Lauf: npx tsx tests/house-founder-seat-adapter.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const cont = await import("../src/app/lib/space-member-continue.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const F = "f".repeat(24), F2 = "e".repeat(24), M = "a".repeat(24);
const T0 = "2026-01-01T00:00:00.000Z";
const house = { id: "space-S", name: "Sonnenweg", founderId: F, removedMembers: [], members: [
  { deviceId: F, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: T0 },
  { deviceId: M, displayName: "Anna", role: "admin", roles: ["admin"], joinedAt: T0, roleGrant: { by: F } },
] };

ok(cont.founderContinueStart(house, F, F2) === "go" && cont.founderContinueStart(house, M, F2) === "not-possible" && cont.founderContinueStart(house, F, M) === "not-possible",
  "1: only the founder continues, never onto a member");

const asked = [];
const ids = cont.seatSpaceIds([house, { ...house, id: "space-dead" }, { ...house, id: "space-other", founderId: M }], F, (id) => { asked.push(id); return id === "space-dead"; });
ok(JSON.stringify(ids) === JSON.stringify(["space-S"]) && asked.includes("space-dead"), "2: the dead house is asked through the web and skipped", JSON.stringify({ ids, asked }));

const hand = { v: 1, space_id: "space-S", old_founder_id: F, new_founder_id: F2, transferred_at: 1, account_signature: "sig" };
const rekeyed = cont.continueMemberInSpace(house, F, F2, { at: T0 });
const next = cont.founderSeatNext(house, rekeyed, F2, hand, T0);
ok(next.founderId === F2 && next.founderTransferChain?.length === 1 && next.founderTransferChain[0].account_signature === "sig" && next.members.every((m) => !("roleGrant" in m)),
  "3: the house after the move: founder id, the hand-over in the chain, no old grant");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
