// 4115r — group visibility of an appointment (Aras 4115m, sheet
// Termin-Fassung6-4115.html): invitees always see the whole entry; group
// members ticked under „Wer darf den Termin außerdem sehen?“ get it too, but
// marked as viewers (no answer asked); nobody else gets anything. A viewer's
// own answer never goes to the organizer (his RSVP door would refuse it and
// it would be resent until its deadline).
//
// Runs as:  npx tsx tests/termin-viewers.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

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
globalThis.window = globalThis.window ?? {
  dispatchEvent: (e) => { sent.push(e?.type); return true; },
  addEventListener() {}, removeEventListener() {},
};
globalThis.CustomEvent = globalThis.CustomEvent ?? class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const inv = await import("../src/app/lib/calendar-invitations.ts");
const J = JSON.stringify;
const ME = "me-dev";

const ev = {
  id: "ev-4115r", title: "Elternabend", date: "2026-11-10", startTime: "19:30", duration: "1h",
  reminder: "none", color: "blue", organizerDeviceId: ME, groupId: "grp-1",
  invitees: [{ deviceId: "karin-dev", displayName: "Karin", status: "pending" }],
  viewers: ["emma-dev", "karin-dev"],
};

// Who gets it.
const targets = inv.inviteTargets(ev, ME).sort();
ok(J(targets) === J(["emma-dev", "karin-dev"]), `invitees and viewers get it, each once (${J(targets)})`);
ok(!targets.includes("mia-dev"), "an unticked group member gets nothing");
ok(J(inv.inviteTargets({ ...ev, viewers: undefined }, ME)) === J(["karin-dev"]), "counter-probe: without viewers only the invitees");

// What travels.
const toViewer = inv.buildCalendarInviteMessage(ev, "emma-dev", "Ich", ME);
ok(toViewer.viewer === true && toViewer.title === "Elternabend", "a viewer gets the whole entry, marked as viewer");
const toInvitee = inv.buildCalendarInviteMessage(ev, "karin-dev", "Ich", ME);
ok(!toInvitee.viewer && toInvitee.title === "Elternabend", "an invitee gets it without the mark");
const shielded = inv.buildCalendarInviteMessage({ ...ev, shielded: true, shieldedRecipients: [] }, "emma-dev", "Ich", ME);
ok(shielded.blocked === true && !shielded.viewer, "an old shielded entry never carries the viewer mark");

// A viewer's answer stays home.
inv.saveInvitations([{
  eventId: "ev-v", title: "Elternabend", date: "2026-11-10", startTime: "19:30", duration: "1h",
  organizerDeviceId: "org-dev", organizerName: "Ola", myStatus: "pending", receivedAt: "2026-10-30T10:00:00.000Z", viewer: true,
}, {
  eventId: "ev-i", title: "Probe", date: "2026-11-11", startTime: "18:00", duration: "1h",
  organizerDeviceId: "org-dev", organizerName: "Ola", myStatus: "pending", receivedAt: "2026-10-30T10:00:00.000Z",
}]);
sent.length = 0;
inv.answerInvitation("ev-v", "accepted");
ok(!sent.includes("aregoland-send-calendar-rsvp"), "a viewer's answer is not sent to the organizer");
ok(inv.loadInvitations().find((i) => i.eventId === "ev-v")?.myStatus === "accepted", "…but it is kept here");
inv.answerInvitation("ev-i", "accepted");
ok(sent.includes("aregoland-send-calendar-rsvp"), "counter-probe: an invitee's answer is sent");
const shown = inv.invitationsToEvents(inv.loadInvitations()).find((e) => e.id === "invite-ev-v");
ok(shown?.viewOnly === true, "the viewer's entry is shown view-only (no answer row)");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ntermin-viewers: all checks green");
