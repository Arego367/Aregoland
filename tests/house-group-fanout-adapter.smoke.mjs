// 4014e — the circle's group event fan-out runs on the core (card 6 part 7e
// for card 11): the plan of `group-fanout.ts` and the attachment ids of
// `group-attachments.ts` are adapters. This drives the real adapters over the
// real core.
//
//   1 a new member gets the invitation with the list, the rest the event
//   2 my name only to who may see it
//   3 served only when every recipient had a target and a held parking
//   4 an attachment id from ten bytes, a stored blob's listing
//
// MUTANT (tests/mutants/tests/house-group-fanout-adapter.smoke.mjs.patch):
// the name rule says yes to everyone → ✗ 2.
//
// Lauf: npx tsx tests/house-group-fanout-adapter.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const F = await import("../src/app/lib/group-fanout.ts");
const A = await import("../src/app/lib/group-attachments.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const me = { deviceId: "a1", displayName: "Ana" };
const r = (id) => ({ deviceId: id, roomId: `a1:${id}` });
const members = [{ deviceId: "a1", displayName: "Ana", role: "owner" }, { deviceId: "n1", displayName: "Neu", role: "member" }];

// 1
const plan = F.groupEventSends(me, "group-x", { action: "member_added", member: { deviceId: "n1" } }, [r("p1"), r("n1")], "t", members, { name: "K" }, () => true);
ok(plan.length === 2 && plan[0].parts[0].evt.action === "group_announce" && plan[0].parts[0].to[0].deviceId === "n1" && plan[1].parts[0].evt.action === "member_added", "1 the invitation and the event", JSON.stringify(plan.map((s) => s.parts.map((p) => p.evt.action))));

// 2
const parts = F.nameGateParts({ _t: "group_event", senderName: "Ana", action: "left" }, [r("p1"), r("q1")], (d) => d === "p1");
const byId = Object.fromEntries(parts.flatMap((p) => p.to.map((t) => [t.deviceId, p.evt.senderName])));
ok(byId.p1 === "Ana" && byId.q1 === "", "2 my name only to who may see it", JSON.stringify(byId));

// 3
ok(F.groupFanoutServed([r("p1")], { targets: [{ deviceId: "p1" }], pendingDeviceIds: ["p1"], parkedDeviceIds: ["p1"] })
  && !F.groupFanoutServed([r("p1")], { targets: [{ deviceId: "p1" }], pendingDeviceIds: ["p1"], parkedDeviceIds: [] }), "3 served only when really served");

// 4
ok(A.attachmentIdOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 255]) === "att-000102030405060708ff", "4 an attachment id");
const e = A.attachmentListingEntry("att-1", { groupId: "group-x", scope: "task" });
ok(e.id === "att-1" && e.container === "group-x" && e.scope === "task" && A.attachmentListingEntry("att-2", undefined).container === "", "4 a stored blob's listing");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
