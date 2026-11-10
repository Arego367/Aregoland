// Room tasks — receive rules, tombstones, proof keeping, outbox (Tile 6 audit).
//
// Checked with the real modules (no rebuild):
//   • A member may not do everything: new tasks only from founder/admin; an
//     assignee may change only status/proof (and advance a series); only
//     founder/admin may change reward points; remove only creator/admin/founder.
//   • Shape checks: wrong house, malformed task → refused, no throw.
//   • `updatedAt` far in the future is clamped, so a task cannot be pinned.
//   • Tombstones: a late upsert or comment does not bring a deleted task back.
//   • Comments: author must be the sender; orphan comments are refused.
//   • Restricted proof: a non-entitled editor does not wipe the proof.
//   • Outbox: a queued removal drops queued upserts of the same task; removal
//     of a sent item keeps a newer queued version; one flush per room at a time.
//   • Pocket money: only known fields are stored, oversized text is refused.
//   • Templates: assignee-by-role sees every role of a multi-role member.
//   • Reward ledger: a sibling device id finds the member.
//
// Run:  npx tsx tests/room-task-receive-rules.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

const {
  loadRoomTasks, saveRoomTasks, loadRoomTaskComments, removeRoomTask, isRoomTaskTombstoned,
  awardRoomTaskCompletion, getRewardBalance,
} = await import("../src/app/lib/room-tasks.ts");
const {
  handleRoomTaskUpsert, handleRoomTaskRemove, handleRoomTaskComment,
  addRoomTaskPending, loadRoomTaskPending, removeRoomTaskPending, roomTaskPendingKey,
  flushRoomTaskPendingQueue, listRoomTaskPendingRooms,
} = await import("../src/app/lib/room-task-pending.ts");
const { addBookingPending, loadBookingPending, removeBookingPending, bookingPendingKey } = await import("../src/app/lib/booking-pending.ts");
// 4025: the block and booking rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { applyIncomingPocketMoneyEntry, applyIncomingPocketMoneyRequest } = await import("../src/app/lib/pocket-money.ts");
const { instantiateTemplate, saveTemplates } = await import("../src/app/lib/room-task-templates.ts");
const { resetSpaceMemberGateCache } = await import("../src/app/lib/space-member-gate.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const SPACE = "haus-1";
const FOUNDER = "AL-founder";
const ADMIN = "AL-admin";
const MULTI = "AL-multi";      // primary role guest, also admin
const KID = "AL-kid";          // child account, assignee
const KID_PC = "AL-kid-pc";    // sibling device of KID
const GUEST = "AL-guest";
const ME = "AL-me";

function seed() {
  store.clear();
  resetSpaceMemberGateCache();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Me" }));
  localStorage.setItem("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Haus", template: "family", founderId: FOUNDER,
    members: [
      { deviceId: FOUNDER, role: "founder", roles: ["founder"] },
      { deviceId: ADMIN, role: "admin", roles: ["admin"] },
      { deviceId: MULTI, role: "guest", roles: ["guest", "admin"] },
      { deviceId: KID, role: "guest", roles: ["guest"], is_child: true, memberDevices: { devices: [{ deviceId: KID }, { deviceId: KID_PC }] } },
      { deviceId: GUEST, role: "guest", roles: ["guest"] },
      { deviceId: ME, role: "guest", roles: ["guest"] },
    ],
    channels: [], rooms: [],
  }]));
}

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
function task(id, over = {}) {
  return {
    id, spaceId: SPACE, title: "Zimmer", assignedTo: [KID], status: "open", proofRequired: false,
    proofVisibility: "requester_and_assignee", tags: [], createdBy: ADMIN,
    createdAt: "2026-10-01T10:00:00.000Z", updatedAt: iso(-60_000), rewardPoints: 2, ...over,
  };
}
const up = (t, sender) => handleRoomTaskUpsert({ _t: "room_task_upsert", spaceId: SPACE, task: t }, sender);
const rm = (taskId, sender) => handleRoomTaskRemove({ _t: "room_task_remove", spaceId: SPACE, taskId, removedAt: iso() }, sender);
const get = (id) => loadRoomTasks(SPACE).find((t) => t.id === id);

console.log("\n── Who may create ──");
seed();
ok(!up(task("t1"), GUEST) && !get("t1"), "a guest cannot create a task");
ok(!up(task("t1"), KID) && !get("t1"), "a child account cannot create a task");
ok(up(task("t1", { createdBy: MULTI }), MULTI) && !!get("t1"), "a member whose SECOND role is admin can create");

console.log("\n── Assignee rights ──");
seed();
up(task("t2"), ADMIN);
const base = get("t2");
ok(!up({ ...base, rewardPoints: 50, updatedAt: iso() }, KID) && get("t2").rewardPoints === 2,
  "the child assignee cannot raise its reward points");
ok(!up({ ...base, title: "Anders", updatedAt: iso() }, KID) && get("t2").title === "Zimmer",
  "the assignee cannot change the title");
ok(up({ ...base, status: "done", updatedAt: iso() }, KID_PC) && get("t2").status === "done",
  "the assignee (from a sibling device) may set the status");
ok(!up({ ...get("t2"), status: "open", updatedAt: iso(1000) }, GUEST) && get("t2").status === "done",
  "a non-assignee guest cannot change the status");
ok(!up({ ...get("t2"), createdBy: GUEST, updatedAt: iso(2000) }, FOUNDER), "createdBy never changes, not even by the founder");
ok(up({ ...get("t2"), rewardPoints: 5, updatedAt: iso(3000) }, FOUNDER) && get("t2").rewardPoints === 5,
  "the founder may change reward points");

console.log("\n── Recurring series: assignee may only advance ──");
seed();
up(task("t3", { recurrence: "FREQ=DAILY", dueDate: "2026-10-05", recurrenceStart: "2026-10-01" }), ADMIN);
ok(!up({ ...get("t3"), dueDate: "2026-10-04", updatedAt: iso() }, KID), "the due date cannot move back");
ok(up({ ...get("t3"), dueDate: "2026-10-06", status: "open", updatedAt: iso() }, KID) && get("t3").dueDate === "2026-10-06",
  "completing an occurrence advances the due date");

console.log("\n── Shape and time ──");
seed();
ok(!up(task("t4", { spaceId: "other" }), ADMIN) && !get("t4"), "task.spaceId must equal msg.spaceId");
let threw = false;
try {
  ok(handleRoomTaskUpsert({ _t: "room_task_upsert", spaceId: SPACE }, ADMIN) === false, "a packet without task is refused");
  ok(handleRoomTaskComment({ _t: "room_task_comment", spaceId: SPACE }, ADMIN) === false, "a packet without comment is refused");
  ok(handleRoomTaskUpsert(null, ADMIN) === false, "a null packet is refused");
} catch { threw = true; }
ok(!threw, "malformed packets do not throw");
up(task("t5", { updatedAt: "9999-12-31T00:00:00.000Z" }), ADMIN);
ok(get("t5").updatedAt < "2100", "a far-future updatedAt is clamped to now + tolerance");
await new Promise((r) => setTimeout(r, 5));
ok(up({ ...get("t5"), title: "Neu", updatedAt: new Date(Date.now() + 6 * 60_000).toISOString() }, ADMIN) && get("t5").title === "Neu",
  "a later edit still wins after the clamp (task not pinned)");

console.log("\n── Remove + tombstone ──");
seed();
up(task("t6"), ADMIN);
ok(!rm("t6", GUEST) && !!get("t6"), "a guest cannot remove a task");
ok(!rm("t6", KID) && !!get("t6"), "the assignee cannot remove a task");
ok(rm("t6", ADMIN) && !get("t6"), "the creator can remove it");
ok(isRoomTaskTombstoned(SPACE, "t6"), "the removal leaves a tombstone");
ok(!up(task("t6", { updatedAt: iso(60_000) }), FOUNDER) && !get("t6"), "a late (even newer) upsert does not resurrect it");
ok(!handleRoomTaskComment({ _t: "room_task_comment", spaceId: SPACE, comment: { id: "c-late", roomTaskId: "t6", authorId: FOUNDER, text: "x", createdAt: iso() } }, FOUNDER),
  "a late comment on the deleted task is refused");
removeRoomTask(SPACE, "t7");
ok(isRoomTaskTombstoned(SPACE, "t7"), "a local delete leaves a tombstone too");
ok(rm("t-unknown", FOUNDER) && isRoomTaskTombstoned(SPACE, "t-unknown"), "a founder removal of an unknown task is remembered");

console.log("\n── Comments ──");
seed();
up(task("t8"), ADMIN);
const comment = (id, authorId, roomTaskId = "t8") => ({ _t: "room_task_comment", spaceId: SPACE, comment: { id, roomTaskId, authorId, text: "Hallo", createdAt: iso() } });
ok(!handleRoomTaskComment(comment("c1", ADMIN), GUEST), "a comment whose author is not the sender is refused");
ok(handleRoomTaskComment(comment("c2", KID), KID_PC), "the author may write from a sibling device");
ok(!handleRoomTaskComment(comment("c3", GUEST, "no-such-task"), GUEST), "an orphan comment is refused");
ok(loadRoomTaskComments(SPACE).map((c) => c.id).join() === "c2", "only the proven comment is stored");

console.log("\n── Restricted proof is not wiped ──");
seed();
const proof = { id: "p1", s3Key: "room-task-attachments/haus-1/p1", fileName: "a.jpg", mimeType: "image/jpeg", size: 1, keyB64: "k", ivB64: "i" };
up(task("t9", { proofAttachment: proof, status: "done" }), ADMIN);
ok(up({ ...task("t9"), status: "done", title: "Neu", proofAttachment: undefined, updatedAt: iso() }, FOUNDER),
  "a non-entitled founder edit is taken");
ok(get("t9").proofAttachment?.id === "p1" && get("t9").title === "Neu", "… but the proof stays");
ok(up({ ...get("t9"), proofAttachment: undefined, status: "open", updatedAt: iso(1000) }, KID) && !get("t9").proofAttachment,
  "the entitled assignee CAN take the proof away");

console.log("\n── Outbox ──");
seed();
const ROOM = `${ME}:${ADMIN}`;
const upItem = (t) => ({ kind: "room_task_upsert", spaceId: SPACE, taskId: t.id, msg: { _t: "room_task_upsert", spaceId: SPACE, task: t } });
const v1 = upItem(task("q1", { title: "v1" }));
const v2 = upItem(task("q1", { title: "v2" }));
ok(addRoomTaskPending(ROOM, v1) === true, "parking returns true when stored");
addRoomTaskPending(ROOM, v2);
removeRoomTaskPending(ROOM, v1.kind, roomTaskPendingKey(v1), v1.msg);
ok(loadRoomTaskPending(ROOM).length === 1 && loadRoomTaskPending(ROOM)[0].msg.task.title === "v2",
  "clearing the sent v1 keeps the newer queued v2");
addRoomTaskPending(ROOM, { kind: "room_task_remove", spaceId: SPACE, taskId: "q1", msg: { _t: "room_task_remove", spaceId: SPACE, taskId: "q1", removedAt: iso() } });
ok(loadRoomTaskPending(ROOM).length === 1 && loadRoomTaskPending(ROOM)[0].kind === "room_task_remove",
  "a queued removal drops the queued upsert of the same task");
let sends = 0;
const fakeManager = {
  sendRoomTaskUpsert: async () => { sends++; await new Promise((r) => setTimeout(r, 5)); return true; },
  sendRoomTaskRemove: async () => { sends++; await new Promise((r) => setTimeout(r, 5)); return true; },
  sendRoomTaskComment: async () => { sends++; return true; },
  // 4350b: an older peer — the send success clears, as before.
  peerSupportsRoomTaskAck: () => false,
};
await Promise.all([flushRoomTaskPendingQueue(fakeManager, ROOM), flushRoomTaskPendingQueue(fakeManager, ROOM)]);
ok(sends === 1, "two flushes at once send the queued item once");
ok(loadRoomTaskPending(ROOM).length === 0 && !listRoomTaskPendingRooms().includes(ROOM), "the flushed queue is gone");

const bMsg1 = { kind: "request_sync", spaceId: SPACE, senderId: ME };
const bMsg2 = { kind: "request_sync", spaceId: SPACE, senderId: ME, extra: 1 };
addBookingPending(ROOM, bMsg1);
addBookingPending(ROOM, bMsg2);
removeBookingPending(ROOM, bookingPendingKey(bMsg1), bMsg1);
ok(loadBookingPending(ROOM).length === 1, "booking: clearing the sent message keeps a newer one with the same key");

console.log("\n── Pocket money wire hygiene ──");
seed();
ok(applyIncomingPocketMoneyEntry({ id: "pme-1", childId: KID, kind: "expense", amountCents: 100, date: "2026-10-05", createdBy: ADMIN, createdAt: iso(), evil: "x".repeat(10) }),
  "a valid entry is taken");
const ledger = JSON.parse(localStorage.getItem("aregoland_pocket_money_ledger"));
ok(ledger.length === 1 && !("evil" in ledger[0]), "… without unknown fields");
ok(!applyIncomingPocketMoneyEntry({ id: "pme-2", childId: KID, kind: "expense", amountCents: 100, date: "2026-10-05", createdBy: ADMIN, createdAt: iso(), note: "x".repeat(5000) }),
  "an oversized note is refused");
ok(!applyIncomingPocketMoneyRequest({ id: "pmr-1", childId: KID, kind: "wish", text: "x".repeat(5000), status: "open", createdBy: KID, createdAt: iso(), updatedAt: iso() }),
  "an oversized wish is refused");

console.log("\n── Templates: multi-role ──");
seed();
saveTemplates(SPACE, [{ id: "tpl", name: "T", items: [{ title: "A", defaultAssigneeRole: "admin" }], createdBy: FOUNDER, createdAt: iso(), updatedAt: iso() }]);
const applied = instantiateTemplate(SPACE, "tpl", { anchorDate: "2026-10-05", createdBy: FOUNDER });
const assigned = applied?.tasks?.[0]?.assignedTo ?? [];
ok(assigned.includes(ADMIN) && assigned.includes(MULTI), "role 'admin' reaches the member whose second role is admin");

console.log("\n── Reward ledger: sibling device ──");
seed();
// 3404: only a device that knows the child awards — here ME as its guardian.
localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: KID, displayName: "Kid" }]));
const awarded = awardRoomTaskCompletion(SPACE, [KID_PC], 3, "occ-1");
ok(awarded.length === 1 && getRewardBalance(SPACE, KID).points === 3, "an award to the sibling device lands on the child's entry");

console.log("\n── MLS welcome: founder only ──");
seed();
{
  const { handleIncomingWelcome } = await import("../src/app/lib/mls/welcome.ts");
  const inner = { v: 1, spaceId: SPACE, welcome: "AAAA", ownKeyPackage: "BBBB", epoch: 1 };
  ok(await handleIncomingWelcome(inner, ME, ADMIN) === false, "a welcome from a non-founder member is refused");
  ok(await handleIncomingWelcome(inner, ME, "") === false, "a welcome without a proven sender is refused");
  ok(await handleIncomingWelcome({ ...inner, spaceId: "not-yet-here" }, ME, FOUNDER) === false,
    "a welcome for a house this device does not know yet is held, not joined");
}

console.log(failed === 0 ? "\nAll checks green." : `\n${failed} check(s) red.`);
process.exit(failed === 0 ? 0 : 1);
