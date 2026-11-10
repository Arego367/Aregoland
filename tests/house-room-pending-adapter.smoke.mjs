// 4013e — the pending queues per pair line run on the core (card 6 part 6e):
// `room-task-pending.ts` and `group-event-pending.ts` are the adapters. This
// drives the real adapters over the real core, with the web's own stamp
// (card 11's receipts), line listing and identity.
//
//   1 a parked group event carries card 11's stamp; parking and clearing fire the change event
//   2 whether something waits reads every line that holds a queue
//   3 the room-task queue dedupes, a removal takes its task's items along, the flush sends in order and clears
//   4 a packet over a line: from a member taken in, from a stranger or without a sender refused
//
// MUTANT (tests/mutants/tests/house-room-pending-adapter.smoke.mjs.patch): the
// adapter parks the bare event instead of the stamped entry → ✗ 1.
//
// Lauf: npx tsx tests/house-room-pending-adapter.smoke.mjs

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
const E = await import("../src/app/lib/group-event-pending.ts");
const P = await import("../src/app/lib/room-task-pending.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const F = "f1f1f1f1f1f1f1f1f1f1f1f1", L = "c3c3c3c3c3c3c3c3c3c3c3c3", X = "9a9a9a9a9a9a9a9a9a9a9a9a";
const R1 = `${F}:${L}`, R2 = `${F}:${X}`;

// 1 — 4348: the group-event queue lies in the travelling pot, addressed by the
// target device: the lines are pair rooms of THIS device (F).
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: F }));
events.length = 0;
ok(E.addGroupEventPending(R1, L, { action: "left", groupId: "g-1", _ob: "ob" }, "ack-1"), "1 a group event is parked");
const q = E.loadGroupEventPending(R1);
ok(q.length === 1 && q[0].key === "left:g-1" && q[0].evt._ob === undefined && q[0]._receipt?.ackId === "ack-1" && typeof q[0]._receipt?.triesUntil === "number", "1 … with card 11's stamp, without the outbox mark", JSON.stringify(q));
ok(events.includes("aregoland-group-event-pending-changed"), "1 parking fires the change event");

// 2
E.addGroupEventPending(R2, X, { action: "meta_updated", groupId: "g-1" }, null);
ok(E.pendingGroupEventState("g-1", "left") === "trying" && E.pendingGroupEventState("g-1", "meta_updated") === "trying", "2 both lines are read");
ok(E.pendingGroupEventState("g-1", "left", Date.now() + 400 * 24 * 3600 * 1000) === "stopped", "2 past the deadline: stopped");
events.length = 0;
E.removeGroupEventPendingForGroup("g-1");
ok(E.loadGroupEventPending(R1).length === 0 && E.loadGroupEventPending(R2).length === 0 && events.filter((t) => t === "aregoland-group-event-pending-changed").length === 1, "2 clearing the group empties every line, one event");

// 3
const S = "space-smoke";
const now = new Date().toISOString();
const task = (id) => ({ id, spaceId: S, title: "T", assignedTo: [], status: "open", createdBy: F, createdAt: now, updatedAt: now });
const up = (id, title = "T") => ({ kind: "room_task_upsert", spaceId: S, taskId: id, msg: { _t: "room_task_upsert", spaceId: S, task: { ...task(id), title } } });
P.addRoomTaskPending(R1, up("t-1")); P.addRoomTaskPending(R1, up("t-1", "newer")); P.addRoomTaskPending(R1, up("t-2"));
ok(P.loadRoomTaskPending(R1).length === 2 && P.loadRoomTaskPending(R1)[0].msg.task.title === "newer", "3 a newer version of an item replaces it and moves to the end");
P.addRoomTaskPending(R1, { kind: "room_task_remove", spaceId: S, taskId: "t-2", msg: { _t: "room_task_remove", spaceId: S, taskId: "t-2" } });
ok(P.loadRoomTaskPending(R1).map((i) => `${i.kind}:${i.taskId}`).join() === "room_task_upsert:t-1,room_task_remove:t-2", "3 a removal takes its task's upsert along");
const sent = [];
await P.flushRoomTaskPendingQueue({
  sendRoomTaskUpsert: async (_r, m) => { sent.push(`up:${m.task.id}`); return true; },
  sendRoomTaskRemove: async (_r, m) => { sent.push(`rm:${m.taskId}`); return true; },
  sendRoomTaskComment: async () => true,
  // 4350b: an older peer — the send success clears, as before.
  peerSupportsRoomTaskAck: () => false,
}, R1);
ok(sent.join() === "up:t-1,rm:t-2" && P.loadRoomTaskPending(R1).length === 0 && P.listRoomTaskPendingRooms().length === 0, "3 the flush sends in order and clears the queue", sent.join());

// 4
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: S, founderId: F, members: [{ deviceId: F, role: "founder" }, { deviceId: L, role: "Lehrer" }] }]));
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: L }));
ok(P.handleRoomTaskUpsert(up("t-3").msg, F), "4 a member's task is taken in");
ok(!P.handleRoomTaskUpsert(up("t-4").msg, X) && !P.handleRoomTaskUpsert(up("t-5").msg, null), "4 a stranger's or a senderless packet is refused");

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
