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

console.log(fail ? `nest-invite: ${fail} red, ${pass} green` : `nest-invite: all ${pass} green`);
process.exit(fail ? 1 : 0);
