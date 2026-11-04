// 4013a — a house's rooms run on the core (card 6 part 6a): `room-tree.ts`,
// `room-membership.ts`, `room-id.ts` and `group-member-rooms.ts` are the
// adapters. This drives the real adapters over the real core.
//
//   1 the tree hands back the CALLER'S own room objects (the screen compares them)
//   2 a parent of another house, a cycle and a self loop are refused
//   3 a parent's mask holds for its sub-room; a role opens its own level only;
//     an edited copy of a room is judged by its own creator/moderator
//   4 the effective members are the caller's own member objects
//   5 which roomId is a group room, the bound group's body, a group's pair rooms
//
// MUTANT (tests/mutants/tests/house-rooms-adapter.smoke.mjs.patch): the tree
// hands back copies instead of the caller's objects → ✗ 1.
//
// Lauf: npx tsx tests/house-rooms-adapter.smoke.mjs

globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const tree = await import("../src/app/lib/room-tree.ts");
const mem = await import("../src/app/lib/room-membership.ts");
const rid = await import("../src/app/lib/room-id.ts");
const gmr = await import("../src/app/lib/group-member-rooms.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-smoke";
const rooms = [
  { id: "top", spaceId: S, memberIds: ["a", "b"], creatorId: "a" },
  { id: "mid", spaceId: S, parentRoomId: "top", memberIds: ["a", "b", "c"], visibleRoles: ["Lehrer"] },
  { id: "low", spaceId: S, parentRoomId: "mid", memberIds: ["b", "c"] },
  { id: "far", spaceId: "space-other", memberIds: ["a"] },
];
const members = [{ deviceId: "a", role: "founder" }, { deviceId: "b", roles: ["Lehrer"] }, { deviceId: "c" }, { deviceId: "d", roles: ["Lehrer"] }];

// 1
const kids = tree.getRoomChildren(rooms, "top");
const down = tree.getRoomDescendants(rooms, "top");
const up = tree.getRoomAncestors(rooms, "low");
ok(kids.length === 1 && kids[0] === rooms[1], "1 children are the caller's own objects", JSON.stringify(kids));
ok(down.length === 2 && down[0] === rooms[1] && down[1] === rooms[2], "1 descendants are the caller's own objects, pre-order");
ok(up.length === 2 && up[0] === rooms[1] && up[1] === rooms[0], "1 ancestors: parent first, the caller's own objects");
ok(tree.findRoomById(rooms, "low") === rooms[2] && tree.findRoomById(rooms, "weg") === null, "1 lookup gives the object or null");

// 2
ok(tree.validateRoomParent(rooms, S, "new", "far") === "cross_space", "2 a parent of another house is refused");
ok(tree.validateRoomParent(rooms, S, "top", "low") === "cycle", "2 a descendant as parent is a cycle");
ok(tree.validateRoomParent(rooms, S, "top", "top") === "self_parent", "2 a room is not its own parent");
ok(tree.validateRoomParent(rooms, S, "new", "weg") === "unknown_parent", "2 an unknown parent is refused");
ok(tree.validateRoomParent(rooms, S, "new", "mid") === null && tree.validateRoomParent(rooms, S, "new", undefined) === null, "2 a fine parent, or none, passes");

// 3
const lowMask = mem.getRoomPrivacyMaskIntersection(rooms, "low", members);
ok(lowMask instanceof Set && [...lowMask].join() === "b", "3 the masks cut along every parent", [...lowMask].join());
ok(!mem.canAccessRoom(rooms, rooms[2], "c", members), "3 a member the top room leaves out does not see the sub-room");
ok(mem.canAccessRoom(rooms, rooms[0], "a", members), "3 the creator sees its room");
ok(!mem.canAccessRoom(rooms, rooms[1], "d", members), "3 a role opens only its own level, not the parent's");
ok(mem.canAccessRoom(rooms, { ...rooms[2], moderatorId: "c" }, "c", members), "3 an edited copy is judged by its own moderator");
ok(!mem.canAccessRoom(rooms, rooms[2], "", members), "3 no device sees nothing");

// 4
const eff = mem.getRoomEffectiveMembers(rooms, "mid", members);
ok(eff.length === 2 && eff[0] === members[0] && eff[1] === members[1], "4 effective members are the caller's own objects", JSON.stringify(eff));

// 5
ok(rid.isGroupRoomId("group-abc") && rid.isGroupRoomId("fg-1") && rid.isGroupRoomId("gb-1") && !rid.isGroupRoomId("a:b"), "5 group rooms by their prefix");
ok(rid.isBoundGroupId("group-gxyz") && !rid.isBoundGroupId("group-xyz") && !rid.isBoundGroupId(7), "5 a bound group by its anchor prefix");
ok(rid.boundGroupBody("group-gabc") === "abc" && rid.boundGroupBody("gb-q") === "q" && rid.boundGroupBody("group-x") === null, "5 the body behind either bound prefix");
let threw = false;
try { rid.isGroupRoomId(7); } catch (e) { threw = e instanceof TypeError; }
ok(threw, "5 a roomId that is no string throws the TypeError the web threw");
const pair = gmr.memberRoomIdsOf([{ deviceId: "zz" }, { deviceId: "me" }, null, { deviceId: "aa" }, { deviceId: "zz" }], "me");
ok(JSON.stringify(pair) === JSON.stringify(["me:zz", "aa:me"]), "5 a group's pair rooms, once each, sorted pair ids", JSON.stringify(pair));

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
