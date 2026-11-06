// 4017e — what the house's node is handed and what it hands back run on the
// core (card 6 part 10d): `node-house-state.ts`, `node-folder-keys.ts` and
// `node-room-tasks.ts` keep their exports as adapters. This drives the real
// adapters over the real core.
//
//   1 the house state carries every channel and room in the wire form, nothing more
//   2 an owed send waits 30 s, then doubled up to ten minutes
//   3 only my own key of an unrestricted folder goes open
//   4 the node's folder keys: capped five minutes ahead, any date the web reads, a member's word kept
//   5 the node's room tasks: each list cut to 100, removals and comments only with their ids
//
// MUTANT (tests/mutants/tests/house-node-state-adapter.smoke.mjs.patch):
// the adapter hands the core only the first channel of the house → ✗ 1.
//
// Lauf: npx tsx tests/house-node-state-adapter.smoke.mjs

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
const hs = await import("../src/app/lib/node-house-state.ts");
const fk = await import("../src/app/lib/node-folder-keys.ts");
const rt = await import("../src/app/lib/node-room-tasks.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-smoke-state";
// 1
const ch = (id) => ({ id, spaceId: S, name: id, readRoles: ["admin"], messages: [{ text: "privat" }], unread: 2 });
const space = { id: S, channels: [ch("a"), ch("b"), ch("c")], rooms: [{ id: "r", spaceId: S, name: "Raum", channels: [ch("rc")], tasks: ["privat"] }] };
const msg = hs.nodeHouseStateMessage(space, { space_id: S, name: "Haus", channels: [ch("a")] });
const text = JSON.stringify(msg);
ok(msg.kind === "house_state" && msg.spaceId === S && msg.state.channels.length === 3 && msg.state.rooms[0].channels[0].id === "rc" && msg.state.name === "Haus", "1 every channel and room goes, the payload's own members kept", text.slice(0, 200));
ok(!text.includes("privat") && !text.includes("unread"), "1 nothing beyond the wire form rides along");
// 2
const timing = { retryMs: 30_000, retryMaxMs: 600_000 };
const waits = [];
let w;
for (let i = 0; i < 7; i++) { w = hs.nextOwedWait(w, timing); waits.push(w); }
ok(JSON.stringify(waits) === JSON.stringify([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000]), "2 an owed send waits longer each time, up to ten minutes", JSON.stringify(waits));
// 3
ok(fk.folderKeyGoesOpen("me", "me", undefined, "open") && !fk.folderKeyGoesOpen("me", "me", undefined, "restricted") && !fk.folderKeyGoesOpen("other", "me", undefined, undefined), "3 only my own key of an unrestricted folder goes open");
// 4
const now = Date.UTC(2026, 9, 21, 12, 0, 0);
const KEY = Buffer.alloc(32, 9).toString("base64");
const key = (x) => ({ folderId: "f", keyId: "k", keyBase64: KEY, setBy: "dev-setter", setAt: "2026-10-21T11:00:00.000Z", ...x });
const taken = fk.nodeFolderKeysTaken({ keys: [key({ setAt: "2030-01-01T00:00:00.000Z" }), key({ setAt: "Tue, 20 Oct 2026 10:00:00 GMT", trust: "member" }), key({ setAt: "gestern" }), key({ folderId: "f".repeat(201) })] }, now);
ok(taken.length === 2 && taken[0].setAt === "2026-10-21T12:05:00.000Z" && !taken[0].memberSaid, "4 a key dated ahead is capped to five minutes", JSON.stringify(taken[0]));
ok(taken[1].setAt === "2026-10-20T10:00:00.000Z" && taken[1].memberSaid === true, "4 a date the web reads beyond ISO, and the node's word „member\" kept", JSON.stringify(taken[1]));
ok(JSON.stringify(fk.nodeFolderKeyRequest(S)) === JSON.stringify({ kind: "folder_key_request", spaceId: S }) && fk.nodeFolderKeysMessage(S, [key({})]).keys.length === 1, "4 the request and the keys message");
// 5
const lists = rt.nodeRoomTaskLists({ tasks: Array.from({ length: 150 }, (_, i) => ({ id: `t${i}` })), removed: [{ id: 5 }, { id: "t-9", removedAt: "x" }], comments: [{ id: "c", authorId: 7 }, { id: "c2", authorId: "dev-m" }] });
ok(lists.tasks.length === 100 && lists.removed.length === 1 && lists.removed[0].id === "t-9" && lists.comments.length === 1 && lists.comments[0].authorId === "dev-m", "5 each list cut to 100, removals and comments only with their ids");
const change = rt.nodeRoomTaskMessage(S, { op: "remove", taskId: "t-1" });
ok(change.kind === "room_task" && change.spaceId === S && change.taskId === "t-1", "5 the room task message");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
