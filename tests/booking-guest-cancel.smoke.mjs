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
//  3. Over the line the moderator refuses a Gast's book_slot and
//     submit_request (and sends the empty view back); a member's go through.
//  4. „1 freier Slot“: spaces.bookingFreeSlots carries _one/_other in all 27
//     languages, and each says the number.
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
// the Haus identity). Since 4460av the rule is the core's relayPlan, the adapter
// sends the empty view on its `empty` — both read where they stand.
const { askDay } = await import("../src/app/lib/day-core.ts");
const pull = { kind: "request_sync", spaceId: "h1", requesterId: GAST };
const gastPlan = askDay("bookings", "relayPlan", { msg: pull, member: true, visible: sync.bookingVisibleTo("h1", GAST) });
ok(gastPlan.do === "answer" && gastPlan.empty === true, "1: a Gast's own pull is answered empty");
const memPlan = askDay("bookings", "relayPlan", { msg: { ...pull, requesterId: MEM }, member: true, visible: sync.bookingVisibleTo("h1", MEM) });
ok(memPlan.do === "answer" && memPlan.empty === false, "1: a member's pull gets the view");
const { readFileSync } = await import("node:fs");
const src = readFileSync(new URL("../src/app/lib/booking-sync.ts", import.meta.url), "utf8");
ok(/plan\.empty \? emptyView\(m\.spaceId, myId\) : reply/.test(src), "1: the adapter sends the empty view on the core's word");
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

// ── 3 ── the moderator over the line: a Gast neither books nor requests.
// This device is the moderator (page identity = MOD, no Haus profile bound).
const { exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await exportKeyPairAsJWK(pair);
store.set("aregoland_identity", JSON.stringify({ deviceId: MOD, displayName: "Mod", publicKeyJwk: jwk.publicKeyJwk, privateKeyJwk: jwk.privateKeyJwk, keyType: "jwk", createdAt: "2026-11-14T00:00:00Z" }));
const { hausIdentity } = await import("../src/app/lib/identities/haus-identity.ts");
ok(hausIdentity("h1")?.deviceId === MOD, "3: this device answers in the Haus as the moderator");
const slotOf = (id) => JSON.parse(store.get("aregoland_booking_templates"))[0].slots.find((s) => s.id === id);
store.set("aregoland_booking_requests", "[]");
sent.length = 0;
await sync.handleBookingRelay({ kind: "book_slot", spaceId: "h1", templateId: "t1", slotId: "s1", memberId: GAST });
ok(slotOf("s1").status === "free" && !slotOf("s1").bookedBy, "3: a Gast's book_slot books nothing");
const toGast = sent.find((d) => d?.targetUserId === GAST);
ok(toGast?.message?.kind === "sync" && toGast.message.templates.length === 0 && toGast.message.requests.length === 0, "3: the Gast gets the empty view back");
ok(sent.find((d) => d?.targetUserId === MEM)?.message?.templates?.length === 1, "3: the member still gets the full view");
ok(!sent.some((d) => d?.message?.kind === "sync" && d.message.templates.some((t) => t.slots.some((x) => x.bookedBy === GAST))), "3: no view carries a Gast booking");
await sync.handleBookingRelay({ kind: "submit_request", spaceId: "h1", request: { id: "rg", templateId: "t1", requestedBy: GAST, status: "pending", createdAt: "x" } });
ok(!loadRequests().some((r) => r.id === "rg"), "3: a Gast's submit_request stores no request");
await sync.handleBookingRelay({ kind: "book_slot", spaceId: "h1", templateId: "t1", slotId: "s1", memberId: MEM });
ok(slotOf("s1").bookedBy === MEM, "3: a member with a role books over the same line");
await sync.handleBookingRelay({ kind: "submit_request", spaceId: "h1", request: { id: "rm", templateId: "t1", requestedBy: MEM, status: "pending", createdAt: "x" } });
ok(loadRequests().some((r) => r.id === "rm"), "3: and her request is stored");

// ── 4 ── the plural: „1 freier Slot", and two forms in every language.
const { produktionsInstanz, roheSprachdatei } = await import("./i18n-production-bundle.mjs");
const LANGS = ["ar", "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "it", "lt", "lv", "mt", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk"];
const i18n = await produktionsInstanz(LANGS);
ok(i18n.t("spaces.bookingFreeSlots", { count: 1, lng: "de" }) === "1 freier Slot", "4: de reads „1 freier Slot“");
ok(i18n.t("spaces.bookingFreeSlots", { count: 3, lng: "de" }) === "3 freie Slots", "4: de reads „3 freie Slots“");
ok(i18n.t("spaces.bookingFreeSlots", { count: 1, lng: "en" }) === "1 free slot", "4: en reads „1 free slot“");
const noForms = LANGS.filter((l) => {
  const sp = roheSprachdatei(l).spaces ?? {};
  return typeof sp.bookingFreeSlots_one !== "string" || typeof sp.bookingFreeSlots_other !== "string" || "bookingFreeSlots" in sp;
});
ok(noForms.length === 0, `4: every language has _one and _other and no endingless text${noForms.length ? ` (missing: ${noForms.join(",")})` : ""}`);
const raw = LANGS.filter((l) => [1, 2, 5, 21].some((n) => !String(i18n.t("spaces.bookingFreeSlots", { count: n, lng: l })).includes(String(n))));
ok(raw.length === 0, `4: every language says the number for 1, 2, 5, 21${raw.length ? ` (not: ${raw.join(",")})` : ""}`);

if (fails) { console.log(`\n${fails} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
