// Buchungs-Slots: Gast-Sicht und Absage einer angenommenen Anfrage (4913e).
//
//  1. A Gast gets an EMPTY view from the moderator — on distribution and on
//     his own pull — and a member with a role the full one. Empty, not
//     nothing: what he held with a role goes once the role is taken. (A Gast
//     sees only what is marked „Auch für Gäste sichtbar", card 6.62; booking
//     templates carry no such mark.)
//  2. Cancelling a booking that came from a request ends that request
//     („cancelled"), on the moderator's and the member's side alike — until
//     4913 it stayed „Angenommen" with the slot free again. Only the request
//     whose slot it was; an old accepted request without a slot only when the
//     member holds no booking in the template any more.
//
// Measured mutant (shipped: tests/mutants/tests/booking-guest-cancel.smoke.mjs.patch):
// `forViewers` hands every member the core's view, Gast or not
// → 1 goes red.
//
// Runs as:  npx tsx tests/booking-guest-cancel.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const sent = [];
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => {
  if (e.type === "aregoland-send-booking-relay") sent.push(e.detail);
  return true;
};
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

const { whenCards } = await import("../src/app/lib/core/app-core.ts");
await whenCards();
const sync = await import("../src/app/lib/booking-sync.ts");
const { loadRequests, saveRequests } = await import("../src/app/lib/booking.ts");

const MOD = "a1a1a1a1a1a1a1a1a1a1a1a1";
const MEM = "b1b1b1b1b1b1b1b1b1b1b1b1";
const GAST = "c1c1c1c1c1c1c1c1c1c1c1c1";
store.set("aregoland_spaces", JSON.stringify([{ id: "h1", members: [
  { deviceId: MOD, role: "founder", roles: ["founder"] },
  { deviceId: MEM, role: "lehrer", roles: ["lehrer"] },
  { deviceId: GAST, role: "guest", roles: ["guest"] },
] }]));
const slot = (id, extra = {}) => ({ id, templateId: "t1", startTime: "10:00", endTime: "10:15", status: "free", ...extra });
store.set("aregoland_booking_templates", JSON.stringify([{
  id: "t1", spaceId: "h1", title: "Sprechtag", createdBy: MOD, date: "2026-11-20", startTime: "10:00", endTime: "11:00",
  slotDuration: 15, slotFlex: "flexible", breakBetween: 0, maxBookingsPerMember: 2,
  slots: [slot("s1"), slot("s2"), slot("s3")],
}]));

// ── 1 ──
ok(sync.bookingVisibleTo("h1", MEM) === true, "1: a member with a role sees booking templates");
ok(sync.bookingVisibleTo("h1", GAST) === false, "1: a Gast does not");
ok(sync.bookingVisibleTo("h1", "unknown") === false, "1: nor somebody not in the Haus");
const msgs = sync.forViewers("h1", MOD, sync.distributionMessages("h1", MOD, [MEM, GAST]));
const forMem = msgs.find((m) => m.to === MEM)?.message;
const forGast = msgs.find((m) => m.to === GAST)?.message;
ok(forMem?.kind === "sync" && forMem.templates.length === 1, "1: the member's view carries the template");
ok(forGast?.kind === "sync" && forGast.senderId === MOD && forGast.spaceId === "h1" && forGast.templates.length === 0 && forGast.requests.length === 0,
  "1: the Gast's view is empty — and still a sync, so an old stand goes");
// A Gast's own pull: the moderator's answer over the line (handleBookingRelay needs
// the Haus identity, so the pull's rule is read where it stands).
const { readFileSync } = await import("node:fs");
const src = readFileSync(new URL("../src/app/lib/booking-sync.ts", import.meta.url), "utf8");
ok(/bookingVisibleTo\(msg\.spaceId, msg\.requesterId\) \? reply : emptyView\(msg\.spaceId, myId\)/.test(src), "1: a Gast's own pull is answered empty");
ok(sync.answerRequestSync("h1", MEM, MOD)?.templates.length === 1, "1: a member's pull gets the template");

// ── 2 ──
// The moderator accepted MEM's request with s1 (the slot stays on the request)
// and booked s2 for an old request that has no slot on record.
sync.applyBookSlot("t1", "s1", MEM);
sync.applyBookSlot("t1", "s2", MEM);
saveRequests([
  { id: "r1", templateId: "t1", requestedBy: MEM, status: "accepted", counterSlotId: "s1", createdAt: "x" },
  { id: "r2", templateId: "t1", requestedBy: MEM, status: "accepted", createdAt: "x" },
  { id: "r3", templateId: "t1", requestedBy: MEM, status: "pending", createdAt: "x" },
]);
const status = (id) => loadRequests().find((r) => r.id === id)?.status;
sent.length = 0;
// The moderator receives MEM's cancellation of s1 over the line.
const owned = sync.applyRelayAction({ kind: "cancel_slot", spaceId: "h1", templateId: "t1", slotId: "s1", memberId: MEM }, MOD);
ok(owned, "2: the moderator applies the cancellation");
ok(sync.cancelRequestOfSlot("t1", "s1", MEM) === true && status("r1") === "cancelled", "2: the request whose slot it was is cancelled");
ok(status("r2") === "accepted" && status("r3") === "pending", "2: the other requests stay");
sync.applyRelayAction({ kind: "cancel_slot", spaceId: "h1", templateId: "t1", slotId: "s2", memberId: MEM }, MOD);
ok(sync.cancelRequestOfSlot("t1", "s2", MEM) === true && status("r2") === "cancelled",
  "2: an accepted request without a slot goes once the member holds no booking there");
ok(sync.cancelRequestOfSlot("t1", "s3", MEM) === false, "2: a cancellation with no request behind it changes nothing");
// The view the moderator sends after it carries the cancelled state to the member.
const after = sync.distributionMessages("h1", MOD, [MEM])[0].message;
ok(after.requests.find((r) => r.id === "r1")?.status === "cancelled", "2: the member's view carries „cancelled“ too");

// The member's side: its own cancellation sets its copy at once.
store.set("aregoland_booking_requests", JSON.stringify([
  { id: "r9", templateId: "t1", requestedBy: MEM, status: "accepted", counterSlotId: "s3", createdAt: "x" },
]));
sync.applyBookSlot("t1", "s3", MEM);
const tmpl = JSON.parse(store.get("aregoland_booking_templates"))[0];
const res = await sync.cancelSlotAsMember("h1", tmpl, "s3", MEM);
ok(res.ok && status("r9") === "cancelled", "2: the member's own cancellation sets its request at once");
ok(sent.some((d) => d?.message?.kind === "cancel_slot"), "2: and the cancellation goes to the moderator");

if (fails) { console.log(`\n${fails} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
