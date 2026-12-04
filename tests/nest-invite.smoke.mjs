// Smoke for the Nest invitation's libs (src/app/lib/nest/nest-invite.ts,
// rules in core/src/cards/cloud/nest_invite.rs; 5737b, card 10 10.77).
//
// Holds:
//   • guest: an offer of the Nest's shape is kept once per place; a broken or
//     gone one is not; answering closes it (a decline goes to the owner as
//     the answer event); an answered offer is never opened again, even when
//     it comes again; every offer goes at its `until`.
//   • owner: an offer opens a place on the first own Nest that opens one,
//     notes it, hands it to the outbox; a decline withdraws the place only
//     from the person it went to, only while it is still an invitation —
//     never an active place (that DELETE would start its removal).
//   • 5738 accept: the guest's claim puts the place into the own Nest list
//     with the guest marker and answers the offer; a held claim stays open,
//     marked, and is taken on the retry; a gone claim adds nothing unless an
//     own device holds the place; a child's place is taken by itself; the
//     owner's app says yes only to the held place it opened for that child.
//   • 5739: a child's place taken by itself shows its Wolke notice until
//     „Ausblenden"; an adult's never does.
//
// Runs as:  npx tsx tests/nest-invite.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (!globalThis.CustomEvent) globalThis.CustomEvent = class extends Event { constructor(t, i) { super(t); this.detail = i?.detail; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const ni = await import("../src/app/lib/nest/nest-invite.ts");
ni.initNestInviteSync();

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const seen = (name) => { const got = []; addEventListener(name, (e) => got.push(e.detail)); return got; };

const NOW = Date.parse("2026-12-02T20:00:00.000Z");
const DAY = 86_400_000;
const offer = (placeId, extra = {}) => ({
  placeId, nest: "http://192.168.1.20:8765/", nestDeviceId: null, deviceId: `AL-PLACE-${placeId}`, publicKeyJwk: { kty: "EC" },
  keyHalf: "half", tag: "abcdefghijklmnopqrstuvwx", claim: "c".repeat(43), until: NOW + 7 * DAY, share: null, child: false,
  ownerName: "Anna", ownerDeviceId: "AL-ANNA-1", sentAt: new Date(NOW).toISOString(), ...extra,
});

// ── Guest ────────────────────────────────────────────────────────────────
const answers = seen(ni.NEST_INVITE_ANSWER_SEND_EVENT);
ok(ni.takeNestInvite(offer("p1"), NOW), "an offer of the Nest's shape is kept");
ok(ni.takeNestInvite(offer("p1"), NOW) && ni.openNestInvites(NOW).length === 1, "the same offer twice is one");
ok(!ni.takeNestInvite(offer("p2", { claim: "short" }), NOW), "a broken claim is not kept");
ok(!ni.takeNestInvite(offer("p3", { until: NOW - 1 }), NOW), "a gone offer is not kept");
ok(!ni.takeNestInvite(offer("p4", { until: NOW + 30 * DAY }), NOW), "an offer longer than the claim's 7 days is not kept");
ok(ni.takeNestInvite(offer("p5", { until: NOW + DAY }), NOW), "a second place is kept beside");
ok(ni.openNestInvites(NOW).map((h) => h.placeId).join() === "p1,p5", "both open");

const id1 = ni.nestInviteId("http://192.168.1.20:8765/x", "p1");
ok(id1 === "http://192.168.1.20:8765#p1", `the id is origin#place (${id1})`);
const answered = ni.answerNestInvite(id1, "declined", NOW + 1000);
ok(answered?.answer === "declined" && Date.parse(answered.updatedAt) > NOW, "the decline is written, stamped later");
ok(answers.length === 1 && answers[0].answer.placeId === "p1" && answers[0].answer.decision === "declined" && answers[0].ownerDeviceId === "AL-ANNA-1", "the decline goes to the owner");
ok(ni.isNestInviteAnswer(answers[0].answer), "the decline has the answer's shape");
ok(ni.answerNestInvite(id1, "accepted", NOW + 2000) === null, "an answered offer takes no second answer");
ok(ni.takeNestInvite(offer("p1"), NOW + 3000) && !ni.openNestInvites(NOW + 3000).some((h) => h.placeId === "p1"), "the same offer again does not open the card again");
ok(ni.answerNestInvite(ni.nestInviteId("http://192.168.1.20:8765", "p5"), "accepted", NOW + 1000)?.answer === "accepted" && answers.length === 1, "an accept sends nothing");

ok(ni.sweepNestInvites(NOW + 2 * DAY) === 1 && !ni.heldNestInvite(ni.nestInviteId("http://192.168.1.20:8765", "p5"), NOW + 2 * DAY), "p5 goes at its until");
ok(ni.sweepNestInvites(NOW + 8 * DAY) === 1, "and p1 at its own");

// ── Owner ────────────────────────────────────────────────────────────────
const calls = [];
const state = new Map();
let placeNo = 0;
ni.setNestPlaceDoors({
  endpoints: () => [{ url: "http://10.0.0.1:8765", deviceId: "AL-GUESTPLACE" }, { url: "http://192.168.1.20:8765", deviceId: "AL-NEST" }],
  async open(nest, body) {
    calls.push(["open", nest, body]);
    if (nest.startsWith("http://10.")) return { ok: false, error: "owner_only" };
    const id = `place${++placeNo}`;
    state.set(id, "invited");
    return { ok: true, place: { id, tag: "t".repeat(24), claim: "k".repeat(43), deviceId: `AL-P-${id}`, publicKeyJwk: { kty: "EC" }, keyHalf: "h", share: body.share, until: Date.now() + 7 * DAY } };
  },
  async stateOf(_nest, placeId) { return state.get(placeId) ?? null; },
  async withdraw(nest, placeId) { calls.push(["withdraw", nest, placeId]); state.delete(placeId); return true; },
  samePerson: (deviceId, contact) => contact === "AL-BEN-1" && (deviceId === "AL-BEN-1" || deviceId === "AL-BEN-2"),
});
const sends = seen(ni.NEST_INVITE_SEND_EVENT);
const made = await ni.inviteToNest({ contactDeviceId: "AL-BEN-1", name: "Ben", child: false, share: 5_000_000, ownerName: "Anna", ownerDeviceId: "AL-ANNA-1" });
ok(made.ok && made.invite.nest === "http://192.168.1.20:8765" && made.invite.nestDeviceId === "AL-NEST", "the first own Nest that opens one is taken (the guest place is passed over)");
ok(sends.length === 1 && sends[0].contactDeviceId === "AL-BEN-1" && sends[0].invite.claim === "k".repeat(43), "the offer goes to the outbox");
ok(ni.sentNestInvites().length === 1, "the offer is noted for the own devices");

const ans = (placeId) => ({ placeId, nest: "http://192.168.1.20:8765", decision: "declined", answeredAt: new Date().toISOString() });
ok(await ni.takeNestInviteAnswer(ans("place1"), "AL-STRANGER") === "stranger", "a decline from another person withdraws nothing");
ok(await ni.takeNestInviteAnswer(ans("nope"), "AL-BEN-1") === "unknown", "a decline for no offer of mine withdraws nothing");
ok(await ni.takeNestInviteAnswer({ ...ans("place1"), decision: "maybe" }, "AL-BEN-1") === "malformed", "only a decline is an answer");
ok(!calls.some((c) => c[0] === "withdraw"), "nothing withdrawn so far");
ok(await ni.takeNestInviteAnswer(ans("place1"), "AL-BEN-2") === "withdrawn" && calls.filter((c) => c[0] === "withdraw").length === 1, "the person's other device declines: withdrawn");
ok(ni.sentNestInvites().length === 0, "the note says withdrawn");
ok(await ni.takeNestInviteAnswer(ans("place1"), "AL-BEN-1") === "withdrawn" && calls.filter((c) => c[0] === "withdraw").length === 1, "the same decline again withdraws nothing more");

await ni.inviteToNest({ contactDeviceId: "AL-BEN-1", name: "Ben", child: false, share: null, ownerName: "Anna", ownerDeviceId: "AL-ANNA-1" });
state.set("place2", "active");
ok(await ni.takeNestInviteAnswer(ans("place2"), "AL-BEN-1") === "claimed" && calls.filter((c) => c[0] === "withdraw").length === 1, "an active place is never removed by a decline");

// ── 5738: accepting — the guest claims; the owner's app says yes to a child's held place ──
const own = [{ url: "http://10.0.0.9:8765", deviceId: "AL-MYNEST" }];
const claims = [];
const claimAnswer = new Map();
const approvals = [];
let holds = [];
let kidIsBen = true;
const baseDoors = {
  endpoints: () => own.map((e) => ({ url: e.url, deviceId: e.deviceId ?? null })),
  async open(nest, body) {
    const id = `place${++placeNo}`;
    state.set(id, "invited");
    return { ok: true, place: { id, tag: "t".repeat(24), claim: "k".repeat(43), deviceId: `AL-P-${id}`, publicKeyJwk: { kty: "EC" }, keyHalf: "h", share: body.share, until: Date.now() + 7 * DAY } };
  },
  async stateOf(_nest, placeId) { return state.get(placeId) ?? null; },
  async withdraw(_nest, placeId) { state.delete(placeId); return true; },
  samePerson: (deviceId, contact) => kidIsBen && contact === "AL-KID-1" && deviceId === "AL-KID-OLD",
  async claim(invite) {
    claims.push(invite.placeId);
    const a = claimAnswer.get(invite.placeId);
    if (a === "throw") throw new Error("not reached");
    return a ?? { status: 200, ok: true, error: null };
  },
  addEndpoint(ep) { own.push(ep); return true; },
  async childHolds() { return holds; },
  async approve(hold) { approvals.push(hold.deviceId); return true; },
};
ni.setNestPlaceDoors(baseDoors);
const T = Date.now();
const gOffer = (placeId, extra = {}) => offer(placeId, { until: T + 7 * DAY, sentAt: new Date(T).toISOString(), ...extra });
const gid = (placeId) => ni.nestInviteId("http://192.168.1.20:8765", placeId);

ni.takeNestInvite(gOffer("g1"), T);
ok(await ni.acceptNestInvite(gid("g1")) === "taken", "an accepted offer is claimed");
const g1 = own.find((e) => e.placeId === "g1");
ok(g1 && g1.url === "http://192.168.1.20:8765/" && g1.deviceId === "AL-PLACE-g1" && g1.guest === true && g1.ownerName === "Anna", "the place is in the own Nest list: owner's address, place's id, guest marker, owner's name");
ok(ni.heldNestInvite(gid("g1"))?.answer === "accepted" && !ni.openNestInvites().some((h) => h.placeId === "g1"), "the offer is answered on every own device");
ok(await ni.acceptNestInvite(gid("g1")) === "no_invite" && claims.filter((c) => c === "g1").length === 1, "an accepted offer is not claimed again");

claimAnswer.set("g2", { status: 409, ok: false, error: "link_refused" });
ni.takeNestInvite(gOffer("g2"), T);
ok(await ni.acceptNestInvite(gid("g2")) === "held", "our server holds the place's link: held");
ok(!!ni.heldNestInvite(gid("g2"))?.heldAt && ni.openNestInvites().some((h) => h.placeId === "g2"), "held: marked, still open, not in the list");
ok(!own.some((e) => e.placeId === "g2"), "a held place is not in the list");
claimAnswer.delete("g2");
ok(await ni.retryHeldNestClaims() === 1 && own.some((e) => e.placeId === "g2"), "after the guardian's yes the held claim is tried again and taken");

claimAnswer.set("g3", { status: 410, ok: false, error: "claim_gone" });
ni.takeNestInvite(gOffer("g3"), T);
ok(await ni.acceptNestInvite(gid("g3")) === "gone" && ni.openNestInvites().some((h) => h.placeId === "g3"), "a gone claim adds nothing");
own.push({ url: "http://192.168.1.20:8765/", deviceId: "AL-PLACE-g3", guest: true, placeId: "g3", ownerName: "Anna" });
ok(await ni.acceptNestInvite(gid("g3")) === "taken" && !ni.openNestInvites().some((h) => h.placeId === "g3"), "gone, but another own device already holds the place: taken");

claimAnswer.set("g4", "throw");
ni.takeNestInvite(gOffer("g4"), T);
ok(await ni.acceptNestInvite(gid("g4")) === "unreachable" && ni.openNestInvites().some((h) => h.placeId === "g4"), "the Nest out of reach: the offer stays open");
ok(await ni.retryHeldNestClaims() === 0 && claims.filter((c) => c === "g4").length === 1, "an adult's offer that was not held is not tried by itself");

ni.takeNestInvite(gOffer("g5", { child: true }), T);
for (let i = 0; i < 20 && !claims.includes("g5"); i++) await new Promise((r) => setTimeout(r, 10));
await new Promise((r) => setTimeout(r, 20));
ok(claims.includes("g5") && own.some((e) => e.placeId === "g5"), "a child's device takes a child's place by itself");

// 5739: the child's Wolke notice — stands for a place taken by itself, never for an adult's, until „Ausblenden".
ok(ni.childNestNotices().map((h) => h.placeId).join() === "g5", "a child's place taken by itself has its notice; an adult's accepted place has none");
ok(ni.hideChildNestNotice(gid("g1")) === false, "an adult's place has no notice to hide");
ok(ni.hideChildNestNotice(gid("g5")) === true && ni.childNestNotices().length === 0, "„Ausblenden\" hides the child's notice");
ok(!!ni.heldNestInvite(gid("g5"))?.noticeHiddenAt && ni.heldNestInvite(gid("g5"))?.answer === "accepted", "the hide stays on the entry (travels to the own devices), the place stays accepted");
ok(ni.hideChildNestNotice(gid("g5")) === false, "a hidden notice is not hidden twice");

// Owner as guardian (D3).
const kid = await ni.inviteToNest({ contactDeviceId: "AL-KID-1", name: "Kid", child: true, share: null, ownerName: "Anna", ownerDeviceId: "AL-ANNA-1" });
const adult = await ni.inviteToNest({ contactDeviceId: "AL-KID-1", name: "Kid", child: false, share: null, ownerName: "Anna", ownerDeviceId: "AL-ANNA-1" });
ok(kid.ok && adult.ok && ni.sentNestInvites().some((s) => s.deviceId === kid.invite.deviceId && s.child === true), "the note keeps the place's id and the child flag");
holds = [
  { deviceId: kid.invite.deviceId, childId: "AL-KID-OLD", state: "pending" },
  { deviceId: adult.invite.deviceId, childId: "AL-KID-OLD", state: "pending" },
  { deviceId: "AL-SOME-PHONE", childId: "AL-KID-OLD", state: "pending" },
];
kidIsBen = false;
ok(await ni.approveChildNestPlaces() === 0 && approvals.length === 0, "a hold of another person's child: no yes");
kidIsBen = true;
ok(await ni.approveChildNestPlaces() === 1 && approvals.join() === kid.invite.deviceId, "only the child's own place gets the yes — not an adult's place, not another device");

console.log(fail ? `nest-invite: ${fail} red, ${pass} green` : `nest-invite: all ${pass} green`);
process.exit(fail ? 1 : 0);
