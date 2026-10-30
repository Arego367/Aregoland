// The spacing of the resend door (2148b).
//
// THE FINDING (2042d, Support #129): the door queues — task, list, calendar,
// and the twelve kinds whose transport stays at the feature (1874) — resent
// every waiting entry on EVERY wave, with no spacing of their own. Text and
// file had one since 2042a: 15 s, doubling per run the line took without a
// receipt, up to 5 min. A line that takes the bytes and never confirms was
// knocked at the pace of the waves.
//
// WHAT THIS RUN ASSERTS:
//
//   1  the spacing itself: not due before 15 s, due after; doubling per
//      unacknowledged run, read off the queue's counter; the ceiling; an
//      entry without a receipt id is never held (nothing waits for it).
//   2  the resend door enforces it: a second queue resend of the same entry
//      answers "not-due" and does NOT call the send; after the spacing it
//      sends again. The delta path is never held. A send the line did not
//      take leaves no record — the next wave tries at once.
//   3  the door's first send counts: after `deliver` took the bytes, the
//      first queue resend is spaced from THAT send.
//   4  the REAL flush chains (task, calendar), twice in a row as two waves
//      would run them: the second wave sends nothing that waits for a receipt
//      — neither the kinds through the door nor the twelve past it; an entry
//      whose own send clears it is not touched by the spacing. After the
//      spacing, the next wave sends again. Nothing is removed by it.
//
// Runs as:  npx tsx tests/resend-spacing.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "node", onLine: true },
  configurable: true,
});
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

// 4098: the calendar invitations and their queue rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { resendNotDue, noteDoorSend, resendSpacingMs, RESEND_THROTTLE_MS, RESEND_SPACING_MAX_MS } =
  await import("../src/app/lib/resend-spacing.ts");
const { resendFromQueue } = await import("../src/app/lib/delivery-resend.ts");
const { deliver, deliveryTargetsFor } = await import("../src/app/lib/delivery-pipeline.ts");
const { admitSendRoom } = await import("../src/app/lib/send-room.ts");
const { SEND_WAY_KINDS } = await import("../src/app/lib/p2p-manager.ts");
const { addTaskPending, flushTaskPendingQueue, loadTaskPending } = await import("../src/app/lib/task-invitations.ts");
const { addCalendarPending, flushCalendarPendingQueue, loadCalendarPending } = await import("../src/app/lib/calendar-invitations.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

/** Runs `fn` with the clock moved forward by `ms`. */
async function later(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try { return await fn(); } finally { Date.now = real; }
}

const ICH = "ich-geraet-0000000000000000";
store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, displayName: "Ich" }));

// ── 1: the spacing ────────────────────────────────────────────────────────
{
  const t0 = 1_000_000;
  noteDoorSend("task", "r1", "ob-1", t0);
  ok(resendNotDue("task", "r1", "ob-1", 0, t0 + RESEND_THROTTLE_MS - 1), "not due 1 ms before 15 s");
  ok(!resendNotDue("task", "r1", "ob-1", 0, t0 + RESEND_THROTTLE_MS), "due at 15 s");
  noteDoorSend("task", "r1", "ob-1", t0);
  ok(resendNotDue("task", "r1", "ob-1", 3, t0 + 119_999) && !resendNotDue("task", "r1", "ob-1", 3, t0 + 120_000),
     "three unacknowledged runs: 120 s, off the queue's counter");
  noteDoorSend("task", "r1", "ob-1", t0);
  ok(resendNotDue("task", "r1", "ob-1", 50, t0 + RESEND_SPACING_MAX_MS - 1) && !resendNotDue("task", "r1", "ob-1", 50, t0 + RESEND_SPACING_MAX_MS),
     "the ceiling holds at 5 min");
  ok(resendSpacingMs(2) === 60_000, "the same formula as 2042a (60 s after two runs)");
  noteDoorSend("task", "r1", null, t0);
  ok(!resendNotDue("task", "r1", null, 0, t0 + 1), "no receipt id: never held — nothing waits for it");
  noteDoorSend("task", "r1", "ob-2", t0);
  ok(!resendNotDue("task-list", "r1", "ob-2", 0, t0 + 1) && !resendNotDue("task", "r2", "ob-2", 0, t0 + 1),
     "the record is per row, room and receipt — another entry is not held");
}

// ── 2: the resend door enforces it ────────────────────────────────────────
{
  const raum = `${ICH}:rd-peer-0000000000000`;
  let sends = 0;
  const take = async () => { sends++; return true; };
  const req = { kind: "task", roomId: raum, receipt: "ob-rd", unackedBefore: 0, via: "queue" };
  ok((await resendFromQueue(req, take)) === true && sends === 1, "the first queue resend goes out");
  const second = await resendFromQueue({ ...req, unackedBefore: 1 }, take);
  ok(second === "not-due" && sends === 1, `the second, right after, is held and the send is NOT called (${second}, ${sends})`);
  ok((await later(29_000, () => resendFromQueue({ ...req, unackedBefore: 1 }, take))) === "not-due" && sends === 1,
     "after one unacknowledged run it is still held at 29 s");
  ok((await later(31_000, () => resendFromQueue({ ...req, unackedBefore: 1 }, take))) === true && sends === 2,
     "at 31 s it goes out again");
  ok((await resendFromQueue({ ...req, via: "delta", unackedBefore: null }, take)) === true && sends === 3,
     "the delta path is never held");

  const raum2 = `${ICH}:rd-fail-0000000000000`;
  const refuse = async () => { sends++; return false; };
  const n = sends;
  await resendFromQueue({ ...req, roomId: raum2 }, refuse);
  ok((await resendFromQueue({ ...req, roomId: raum2 }, take)) === true && sends === n + 2,
     "a send the line did not take leaves no record — the next wave tries at once");
}

// ── 3: the door's first send counts ───────────────────────────────────────
{
  const peer = "sp-peer-00000000000000";
  const [ziel] = deliveryTargetsFor("task", { fromDeviceId: ICH, anchors: [peer] });
  let parkedAck = null;
  const wire = {
    send: async () => true,
    park: async (_t, ackId) => { parkedAck = ackId; },
    unpark: async () => {},
    acknowledges: () => true,
    wake: () => {},
  };
  await deliver("task", { fromDeviceId: ICH, anchors: [peer] }, wire);
  ok(typeof parkedAck === "string" && parkedAck.length > 0, `the door parked under its own receipt id (${parkedAck})`);
  let sends = 0;
  const r = await resendFromQueue({ kind: "task", roomId: ziel.roomId, receipt: parkedAck, unackedBefore: 0, via: "queue" }, async () => { sends++; return true; });
  ok(r === "not-due" && sends === 0, `the first resend right after the door's send is held (${r})`);
}

// ── 4: the real flush chains, two waves in a row ──────────────────────────
{
  const raum = `${ICH}:fw-peer-0000000000000`;
  const count = new Map();
  const bump = (weg) => count.set(weg, (count.get(weg) ?? 0) + 1);
  const ja = (weg) => async () => { bump(weg); return true; };
  const mitAusweis = (weg) => async (r) => { bump(weg); return admitSendRoom(r, weg, SEND_WAY_KINDS[weg]) !== null; };
  const manager = {
    peerSupportsHaveAsk: () => false,
    peerSupportsPlanAck: () => true,
    sendTaskInvite: mitAusweis("sendTaskInvite"), sendTaskStatusUpdate: ja("sendTaskStatusUpdate"),
    sendTaskListInvite: mitAusweis("sendTaskListInvite"), sendTaskListItemStatus: ja("sendTaskListItemStatus"),
    sendTaskInviteRevoke: mitAusweis("sendTaskInviteRevoke"), sendTaskListInviteRevoke: mitAusweis("sendTaskListInviteRevoke"),
    sendTaskInviteDecline: ja("sendTaskInviteDecline"),
    sendTaskApprovalReport: ja("sendTaskApprovalReport"), sendTaskApprovalDecision: ja("sendTaskApprovalDecision"),
    sendFamilyReward: ja("sendFamilyReward"),
    sendCalendarInvite: mitAusweis("sendCalendarInvite"), sendCalendarInviteCancel: mitAusweis("sendCalendarInviteCancel"),
    sendCalendarRsvp: ja("sendCalendarRsvp"), sendCalendarProposal: ja("sendCalendarProposal"),
    sendCalendarProposalResponse: ja("sendCalendarProposalResponse"),
    sendEventAlternativeProposal: ja("sendEventAlternativeProposal"),
  };
  // Through the door (Ausweis) and past it (one of the twelve), each waiting
  // for a receipt; plus one old entry without a receipt id, which its own send
  // success clears (**S15**).
  addTaskPending(raum, { kind: "task_invite", taskId: "T1", ackId: "ob-t1", msg: { _t: "task_invite", taskId: "T1" } });
  addTaskPending(raum, { kind: "task_status_update", taskId: "T2", ackId: "ob-t2", msg: { _t: "task_status_update", taskId: "T2" } });
  addTaskPending(raum, { kind: "task_list_item_status", listId: "L1", taskId: "T3", msg: { _t: "task_list_item_status", listId: "L1", taskId: "T3" } });
  addCalendarPending(raum, { kind: "invite", eventId: "E1", ackId: "ob-e1", invite: { _t: "calendar_invite", eventId: "E1" } });
  addCalendarPending(raum, { kind: "rsvp", eventId: "E2", ackId: "ob-e2", rsvp: { _t: "calendar_rsvp", eventId: "E2" } });

  ok(loadTaskPending(raum).length === 3 && loadCalendarPending(raum).length === 2,
     "precondition: five entries are waiting — otherwise every check below measures an empty queue");
  const wave = async () => { await flushTaskPendingQueue(manager, raum); await flushCalendarPendingQueue(manager, raum); };
  const snapshot = () => Object.fromEntries(count);

  await wave();
  const first = snapshot();
  ok(first.sendTaskInvite === 1 && first.sendTaskStatusUpdate === 1 && first.sendTaskListItemStatus === 1
     && first.sendCalendarInvite === 1 && first.sendCalendarRsvp === 1,
     `wave 1 sends every entry once (${JSON.stringify(first)})`);
  ok(!loadTaskPending(raum).some((i) => i.kind === "task_list_item_status"),
     "the entry without a receipt id is cleared by its own send, as before");

  await wave();
  const second = snapshot();
  ok(Object.keys(first).length === 5 && JSON.stringify(second) === JSON.stringify(first),
     `wave 2, right after: nothing that waits for a receipt goes out again (${JSON.stringify(second)})`);
  ok(loadTaskPending(raum).length === 2 && loadCalendarPending(raum).length === 2,
     "nothing is removed by the spacing — the entries keep lying");

  // One unacknowledged run each → 30 s.
  await later(20_000, wave);
  ok(JSON.stringify(snapshot()) === JSON.stringify(first), "at 20 s still held (one unacknowledged run → 30 s)");
  await later(31_000, wave);
  const third = snapshot();
  ok(third.sendTaskInvite === 2 && third.sendTaskStatusUpdate === 2 && third.sendCalendarInvite === 2 && third.sendCalendarRsvp === 2,
     `at 31 s every waiting entry goes out again — through the door and past it (${JSON.stringify(third)})`);
  const attempts = loadTaskPending(raum).map((i) => i.attempts ?? 0).concat(loadCalendarPending(raum).map((i) => i.attempts ?? 0));
  ok(attempts.length === 4 && attempts.every((n) => n === 2), `the counter the cap reads counts the runs that went out, not the waves (${attempts})`);
}

if (failed) {
  console.error(`\n${failed} Fehler`);
  process.exit(1);
}
console.log("\nAlle Pruefungen gruen");
