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
const { readFileSync } = await import("node:fs");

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

// ── Wiring: the handler goes through the gate with the flag ────────────────
const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
const at = src.indexOf("const seriesInvite = existingInvite ? undefined : seriesInvitationOf(");
const seg = src.slice(at, at + 1200);
ok(at > 0 && /const gate = gateIncomingShare\(\{[^;]*seriesPiece: !!seriesInvite \}\);/.test(seg), "the invite handler asks the gate, with the series flag [core]");
ok(!/seriesInvite\s*\?\s*'apply'/.test(seg), "no bypass around the gate is left");
ok(/\.\.\.\(invite\.splitFrom \? \{ splitFrom: invite\.splitFrom \} : \{\}\)/.test(src), "the stored invitation keeps splitFrom (the piece count)");

console.log(failed ? `\n${failed} failed` : "\nALL PASS");
process.exit(failed ? 1 : 0);
