// 4013b — a house's room-task records run on the core (card 6 part 6b):
// `room-tasks.ts` is the adapter. This drives the real adapter over the real
// core, with the web's own attachment check and series rule answering it.
//
//   1 a patch's `undefined` member clears the field (the series ends with its rule)
//   2 the core asks the web: a bad attachment is refused, a good one kept; a series moves on
//   3 a child account may not create; the founder may; a plain member may not
//   4 the fan-out sends the caller's task to who may see the proof, a copy without it to the rest
//   5 a stored list the code cannot read throws the TypeError the web threw
//
// MUTANT (tests/mutants/tests/house-room-tasks-adapter.smoke.mjs.patch): the
// adapter sends the patch as plain JSON (its `undefined` members dropped) → ✗ 1.
//
// Lauf: npx tsx tests/house-room-tasks-adapter.smoke.mjs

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
const sent = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { if (e.type === "aregoland-send-room-task-upsert") sent.push(e.detail); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const T = await import("../src/app/lib/room-tasks.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const S = "space-smoke";
const F = "f1f1f1f1f1f1f1f1f1f1f1f1", A = "a1a1a1a1a1a1a1a1a1a1a1a1", L = "c3c3c3c3c3c3c3c3c3c3c3c3", K = "e5e5e5e5e5e5e5e5e5e5e5e5";
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: S, founderId: F, members: [
  { deviceId: F, role: "founder" }, { deviceId: A, role: "admin" }, { deviceId: L, role: "Lehrer" }, { deviceId: K, role: "guest" },
] }]));

// 1
const t = T.addRoomTask(S, { title: "Rasen", assignedTo: [K], createdBy: F, dueDate: "2026-11-10", recurrence: "FREQ=DAILY" });
ok(typeof t.id === "string" && t.id.length === 36 && t.recurrenceStart === "2026-11-10", "1 an added series has a drawn id and its anchor", JSON.stringify(t));
const cleared = T.updateRoomTask(S, t.id, { recurrence: undefined });
ok(cleared && cleared.recurrence === undefined && cleared.recurrenceStart === undefined, "1 a patch's undefined member clears the series", JSON.stringify(cleared));
ok(T.getRoomTask(S, t.id)?.recurrence === undefined, "1 … and the store holds it cleared");

// 2
const now = new Date().toISOString();
const att = (s3Key) => ({ id: "att-1", s3Key, mimeType: "image/jpeg", size: 10, keyB64: "a2V5", ivB64: "aXY=", uploadedBy: K });
const incoming = (o) => ({ id: "in-1", spaceId: S, title: "Beweis", assignedTo: [K], status: "open", createdBy: F, createdAt: now, updatedAt: now, ...o });
ok(!T.applyIncomingRoomTask(S, incoming({ proofAttachment: att("room-task-attachments/other-house/att-1") }), F), "2 an attachment of another house is refused (asked of the web)");
ok(T.applyIncomingRoomTask(S, incoming({ proofAttachment: att(`room-task-attachments/${S}/att-1`) }), F), "2 a good attachment is kept");
const series = T.addRoomTask(S, { title: "Müll", assignedTo: [K], createdBy: F, dueDate: "2026-11-10", recurrence: "FREQ=DAILY;COUNT=2" });
const step1 = T.completeRoomTaskOccurrence(S, series.id);
ok(step1?.advanced === true && step1.task.dueDate === "2026-11-11" && step1.occurrenceId === `${series.id}:2026-11-10`, "2 a series moves on (card 5's rule)", JSON.stringify(step1));
const step2 = T.completeRoomTaskOccurrence(S, series.id);
ok(step2?.advanced === false && step2.task.status === "done", "2 … and runs out", JSON.stringify(step2));

// 3
ok(T.createAllowed(S, F) && T.createAllowed(S, A) && !T.createAllowed(S, L), "3 founder and admin may create, a member not");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: F, is_child: true }));
ok(!T.createAllowed(S, F), "3 a child account may not create");
localStorage.removeItem("aregoland_identity");

// 4
sent.length = 0;
const proof = { ...incoming({ id: "in-2", proofAttachment: att(`room-task-attachments/${S}/att-1`), proofVisibility: "requester_and_assignee" }) };
T.fanOutRoomTaskUpsert(S, proof);
const [full, stripped] = sent;
ok(sent.length === 2 && full.msg.task === proof && JSON.stringify(full.recipientDeviceIds) === JSON.stringify([F, K]), "4 the caller's task to its creator and assignee", JSON.stringify(sent.map((x) => x.recipientDeviceIds)));
ok(stripped && stripped.msg.task !== proof && stripped.msg.task.proofAttachment === undefined && stripped.msg.task.title === "Beweis" && JSON.stringify(stripped.recipientDeviceIds) === JSON.stringify([A, L]), "4 a copy without the proof to the rest");
ok(proof.proofAttachment !== undefined, "4 the caller's own task keeps its proof");

// 5
localStorage.setItem(`aregoland_room_tasks_${S}`, "[null]");
let threw = false;
try { T.getRoomTask(S, "x"); } catch (e) { threw = e instanceof TypeError; }
ok(threw, "5 a stored list the code cannot read throws a TypeError");

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
