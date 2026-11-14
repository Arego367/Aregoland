// Smoke test for 3005t — a piece split from a calendar series no longer skips
// the consent gate's decline note and child lock.
//
// Review 3223 (a8fad755, 3195f): a `calendar_invite` whose `splitFrom` named a
// stored series of the same proven organizer got „apply" WITHOUT
// `gateIncomingShare` — past the consent question, the decline note
// (`hasDeclined`), the child lock (`isChildLocked`) and the pending cap.
// `splitFrom` is the sender's word: whoever once invited me to a series could
// push any number of unrelated appointments into my calendar, a locked child's
// too, with my series answer copied onto them.
//
// Now the shortcut is a flag INSIDE the gate (`seriesPiece`), behind the
// decline note and the child lock, and `seriesInvitationOf` only names a
// series that was answered „zugesagt"/„vielleicht", is not revoked, and has
// fewer than MAX_SERIES_PIECES pieces.
//
// Run: `npx tsx tests/calendar-series-piece-gate.smoke.mjs`.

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}
globalThis.dispatchEvent = () => true;

const { gateIncomingShare, shareIdOf, declinePendingShare, PENDING_SHARES_KEY } = await import("../src/app/lib/share-consent.ts");
const CI = await import("../src/app/lib/calendar-invitations.ts");
const G = await import("../src/app/lib/day-wire-guard.ts");
const { decideCalendarInviteGate } = await import("../src/app/lib/calendar-invite-gate.ts");
const { readFileSync } = await import("node:fs");
// 4023: the invitation packet is read by the core's cards module (part `wire`).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, label) {
  if (cond) console.log(`ok   ${label}`);
  else { failed++; console.error(`FAIL ${label}`); }
}

localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Me" }));
localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify(["M1"]));
const ORG = "org-x";
const piece = (objectId, seriesPiece) => gateIncomingShare({
  kind: "calendar", objectId, fromDeviceId: ORG, peerId: ORG, title: "Termin",
  payload: { invite: { eventId: objectId } }, seriesPiece,
});

// ── The gate ────────────────────────────────────────────────────────────────
ok(piece("p1", true) === "apply", "a series piece from the proven organizer goes in");
ok(piece("p2", false) === "held", "without the series flag it asks, as any invitation");
localStorage.removeItem(PENDING_SHARES_KEY);
ok(piece("p3", false) === "held", "p3 parked");
declinePendingShare(shareIdOf("calendar", "p3"));
ok(piece("p3", true) === "dropped", "a declined appointment stays declined, also as a series piece [core]");
const ident = localStorage.getItem("aregoland_identity");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Me", is_child: true }));
ok(piece("p4", true) === "dropped", "a locked child gets no series piece from a non-guardian [core]");
localStorage.setItem("aregoland_identity", ident);
ok(gateIncomingShare({ kind: "calendar", objectId: "p5", fromDeviceId: ORG, peerId: "someone-else", title: "t", payload: {}, seriesPiece: true }) === "held",
  "an unproven sender gets nothing from the flag");

// ── Which series counts ─────────────────────────────────────────────────────
const add = (eventId, extra = {}) => CI.addInvitation({ eventId, title: "Training", date: "2026-11-03", startTime: "18:00", duration: "1h",
  organizerDeviceId: ORG, organizerName: "Ola", rrule: "FREQ=WEEKLY;BYDAY=TU", ...extra });
add("ser");
ok(CI.seriesInvitationOf("ser", ORG) === undefined, "an unanswered series makes no shortcut [core]");
CI.updateRsvp("ser", "declined");
ok(CI.seriesInvitationOf("ser", ORG) === undefined, "a declined series makes no shortcut");
CI.updateRsvp("ser", "accepted");
ok(CI.seriesInvitationOf("ser", ORG)?.eventId === "ser", "an accepted series makes the shortcut");
CI.updateRsvp("ser", "maybe");
ok(CI.seriesInvitationOf("ser", ORG)?.eventId === "ser", "a „vielleicht“ series too");
ok(CI.seriesInvitationOf("ser", "someone-else") === undefined, "another sender naming the series finds nothing");
const all = CI.loadInvitations();
CI.saveInvitations(all.map((i) => (i.eventId === "ser" ? { ...i, revoked: "deleted" } : i)));
ok(CI.seriesInvitationOf("ser", ORG) === undefined, "a series the organizer pulled back makes no shortcut");
CI.saveInvitations(CI.loadInvitations().map((i) => (i.eventId === "ser" ? { ...i, revoked: undefined } : i)));
for (let n = 0; n < CI.MAX_SERIES_PIECES; n++) add(`piece-${n}`, { rrule: undefined, splitFrom: "ser" });
ok(CI.seriesInvitationOf("ser", ORG) === undefined, `after ${CI.MAX_SERIES_PIECES} pieces a further one asks [core]`);

// ── The handler's decision, driven with a wire invite (3005u) ─────────────
// `onCalendarInvite` parses the packet (`parseCalendarInvite`) and asks
// `decideCalendarInviteGate` — the same call runs here with the parsed form.
localStorage.removeItem("aregoland_cal_invitations");
for (const k of [...store.keys()]) if (k.includes("invitation")) store.delete(k);
const wire = (over) => G.parseCalendarInvite({
  _t: "calendar_invite", eventId: "x-1", title: "Party", date: "2026-11-10", startTime: "20:00",
  duration: "1h", organizerDeviceId: ORG, organizerName: "Ola", ...over,
});
const decide = (inv, peerId = ORG) => decideCalendarInviteGate({
  invite: inv, peerId, existingInvite: CI.loadInvitations().find((i) => i.eventId === inv.eventId), inviteRecord: { eventId: inv.eventId },
});
localStorage.removeItem(PENDING_SHARES_KEY);
add("real-ser");
CI.updateRsvp("real-ser", "accepted");

const forgedUnknown = wire({ eventId: "f-1", splitFrom: "no-such-series" });
ok(forgedUnknown?.splitFrom === "no-such-series", "the forged splitFrom survives parsing (it is only an id)");
ok(decide(forgedUnknown).gate === "held", "forged splitFrom naming no series: asks like any invitation [core]");

add("foreign-ser", { organizerDeviceId: "org-other" });
CI.updateRsvp("foreign-ser", "accepted");
ok(decide(wire({ eventId: "f-2", splitFrom: "foreign-ser" })).gate === "held", "splitFrom naming another organizer's series: asks [core]");

add("pending-ser");
ok(decide(wire({ eventId: "f-3", splitFrom: "pending-ser" })).gate === "held", "splitFrom naming a series I never answered: asks [core]");

const legit = decide(wire({ eventId: "f-4", splitFrom: "real-ser" }));
ok(legit.gate === "apply" && legit.seriesInvite?.eventId === "real-ser", "a real piece of an accepted series goes in and names the series");

localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "M1", displayName: "Me", is_child: true }));
ok(decide(wire({ eventId: "f-5", splitFrom: "real-ser" })).gate === "dropped", "a locked child: even a real series piece from a non-guardian is dropped [core]");
localStorage.setItem("aregoland_identity", ident);

ok(decide(wire({ eventId: "f-6", splitFrom: "real-ser" }), "org-stranger").seriesInvite === undefined,
  "a sender who is not the series' organizer gets no series");

// ── Wiring: the handler asks exactly this function ─────────────────────────
const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
const at = src.indexOf("manager.onCalendarInvite(");
const seg = src.slice(at, src.indexOf("manager.onCalendarInviteCancel(", at));
ok(at > 0 && /const \{ gate, seriesInvite(?:, \w+)* \} = decideCalendarInviteGate\(\{ invite, peerId, existingInvite, inviteRecord \}\);/.test(seg), "onCalendarInvite decides through decideCalendarInviteGate [core]");
ok(!/seriesInvite\s*\?\s*'apply'/.test(seg) && !/gateIncomingShare\(/.test(seg), "no second gate call or bypass in the handler");
ok(/\.\.\.\(invite\.splitFrom \? \{ splitFrom: invite\.splitFrom \} : \{\}\)/.test(seg), "the stored invitation keeps splitFrom (the piece count)");

console.log(failed ? `\n${failed} failed` : "\nALL PASS");
process.exit(failed ? 1 : 0);
