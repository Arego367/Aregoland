// 4013c — a house's room-task rewards run on the core (card 6 part 6c): the
// reward part of `room-tasks.ts` is the adapter. This drives the real adapter
// over the real core, with the web's own answers (my children, local days).
//
//   1 rewards are on in a family house, on a guardian's device for its child's house, off elsewhere
//   2 a booking goes to my child only, once; the house version rises and the spaces event fires
//   3 nothing booked: no version, no event
//   4 the balance is derived (points, stars, streak to today in local time) and summed over houses
//
// MUTANT (tests/mutants/tests/house-room-rewards-adapter.smoke.mjs.patch): the
// adapter forgets to raise the house version → ✗ 2.
//
// Lauf: npx tsx tests/house-room-rewards-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
const events = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const T = await import("../src/app/lib/room-tasks.ts");
const { SpaceVersionStore } = await import("../src/app/lib/gossip.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-family", S2 = "space-club", S3 = "space-work";
const F = "f1f1f1f1f1f1f1f1f1f1f1f1", K = "e5e5e5e5e5e5e5e5e5e5e5e5", G = "d4d4d4d4d4d4d4d4d4d4d4d4";
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: F }));
localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: K, displayName: "Kim" }]));
localStorage.setItem("aregoland_spaces", JSON.stringify([
  { id: S, template: "family", members: [{ deviceId: F, role: "founder" }, { deviceId: K, role: "guest" }, { deviceId: G, role: "guest" }] },
  { id: S2, template: "club", members: [{ deviceId: G, role: "founder" }, { deviceId: K, role: "guest" }] },
  { id: S3, template: "work", members: [{ deviceId: G, role: "founder" }] },
]));

// 1
ok(T.isRewardActiveForSpace(S) && T.isRewardActiveForSpace(S2) && !T.isRewardActiveForSpace(S3), "1 on in the family house and the child's club, off at work");

// 2
events.length = 0;
const v0 = SpaceVersionStore.get(S).version;
const first = T.awardRoomTaskCompletion(S, [K, G], 7, "occ-1");
ok(JSON.stringify(first) === JSON.stringify([K]), "2 the booking goes to my child only", JSON.stringify(first));
const meta = SpaceVersionStore.get(S);
ok(meta.version === v0 + 1 && meta.lastChangedBy === F && meta.lastChangedRole === "founder", "2 the house version rises with my role", JSON.stringify(meta));
ok(events.includes("aregoland:spaces-changed"), "2 the spaces event fires", events.join(","));

// 3
events.length = 0;
const again = T.awardRoomTaskCompletion(S, [K], 7, "occ-1");
ok(again.length === 0 && SpaceVersionStore.get(S).version === v0 + 1 && events.length === 0, "3 the same occurrence again: nothing, no version, no event");

// 4
T.awardRoomTaskCompletion(S2, [K], 5, "occ-2");
const b = T.getRewardBalance(S, K);
const d = new Date();
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
ok(b && b.points === 7 && b.stars === 0 && b.streak === 1 && b.lastTaskDoneDay === today, "4 the balance: points, stars, streak and today in local time", JSON.stringify(b));
const all = T.aggregateRewardBalanceForChild(K, [S, S2, S3]);
ok(all.points === 12 && all.stars === 1 && all.streak === 1, "4 summed over houses, stars from the sum", JSON.stringify(all));
ok(T.pointsToStars(25) === 2 && T.pointsToStars(undefined) === 0, "4 points to stars");

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
