// Eingangs-Pruefung und Absender-Bindung der Tag-Pakete (2944c #2/#5/#6/#7/#8/#19/#21,
// 2944e #1/#2/#10/#13).
//
// WAS DIESER LAUF ZUSICHERT:
//   V   Jede Sorte weist kaputte Form ab (fehlendes Datum/Uhrzeit, Objekt statt
//       Text, kaputte Serie) und kuerzt Freitext.
//   P   Verwalter-Antwort: nur vom gefragten Verwalter an der Leitung; mit
//       Termin-Kennung liegt beim Kind DERSELBE Termin (Einladung, zugesagt).
//   A   Anhang-Kopf: Kennung, Stueck-Zahl, Mime geprueft.
//   K   Aufgaben-Einladung: Huelle und Aufgabe nennen dieselbe Kennung.
//   W   Terminanfrage (fort seit 3300g): ein von einer aelteren Fassung
//       geparkter `slot_*`-Eintrag geht ohne Senden weg und haelt den
//       naechsten Eintrag desselben Raums nicht auf.
//   G   Gegenvorschlag (Audit P6-3): das Vorkommen einer Serie reist mit und
//       wird geprueft; uebernehmbar nur der eigene Termin vom Eingeladenen, eine
//       Serie nur mit einem Vorkommen, das es noch gibt. Ein abgetrenntes
//       Stueck nennt seine Serie (3195f), gefunden nur vom Organisator der Serie.
//
// Laeuft als:  TZ=Europe/Berlin npx tsx tests/day-wire-guard.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}

const G = await import("../src/app/lib/day-wire-guard.ts");
const CE = await import("../src/app/lib/calendar-events-store.ts");
const CI = await import("../src/app/lib/calendar-invitations.ts");
const CP = await import("../src/app/lib/calendar-proposals.ts");
const TI = await import("../src/app/lib/task-invitations.ts");
const CA = await import("../src/app/lib/calendar-conflict-actions.ts");
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { failed += 1; console.log(`✗ ${label}`); }
}

// ── V: Form ─────────────────────────────────────────────────────────────────
const invite = {
  _t: "calendar_invite", eventId: "ev-1", title: "Zahnarzt", date: "2026-10-05", startTime: "09:30",
  duration: "custom", customDurationMinutes: 45, organizerDeviceId: "org", organizerName: "Ola",
  rrule: "FREQ=WEEKLY;BYDAY=MO", exdates: ["2026-10-12"],
};
const pi = G.parseCalendarInvite(invite);
ok(pi && pi.customDurationMinutes === 45 && pi.rrule === "FREQ=WEEKLY;BYDAY=MO" && pi.exdates?.length === 1, "V invite keeps series + custom duration (#9)");
const withSkip = G.parseCalendarInvite({ ...invite, endDate: "2026-10-07", skipDays: ["2026-10-12"] });
ok(withSkip && withSkip.skipDays?.[0] === "2026-10-12", "V invite keeps skipped span days (3196)");
ok(G.parseCalendarInvite({ ...invite, skipDays: ["12.10.2026"] }) === null, "V invite with a malformed skipped day rejected");
ok(G.parseCalendarInvite({ ...invite, skipDays: "2026-10-12" }) === null, "V invite with skipDays not a list rejected");
ok(G.parseCalendarInvite({ ...invite, startTime: undefined }) === null, "V invite without startTime rejected");
ok(G.parseCalendarInvite({ ...invite, date: "2026-02-31" }) === null, "V invite with 31.02. rejected");
ok(G.parseCalendarInvite({ ...invite, startTime: "24:00" }) === null, "V invite with 24:00 rejected");
ok(G.parseCalendarInvite({ ...invite, duration: "3h" }) === null, "V invite with unknown duration rejected");
ok(G.parseCalendarInvite({ ...invite, rrule: { x: 1 } }) === null, "V invite with object rrule rejected");
ok(G.parseCalendarInvite({ ...invite, endDate: "2026-10-01" }) === null, "V invite with endDate before date rejected");
ok(G.parseCalendarInvite({ ...invite, customDurationMinutes: 99999 }) === null, "V invite with huge custom duration rejected");
const obj = G.parseCalendarInvite({ ...invite, organizerName: { evil: 1 }, note: "x".repeat(5000) });
ok(obj && typeof obj.organizerName === "string" && obj.note.length === G.NOTE_MAX, "V object name -> string, long note cut");
const blocked = G.parseCalendarInvite({ ...invite, blocked: true, note: "geheim" });
ok(blocked && blocked.title === "" && blocked.note === undefined && blocked.rrule, "V blocked invite drops content, keeps time window");

ok(G.parseCalendarProposal({ _t: "calendar_proposal", proposalId: "p", childDeviceId: "c", title: 5, date: "2026-10-05", startTime: "10:00", duration: "1h" }) === null, "V proposal with non-text title rejected");
ok(G.parseEventAlternativeProposal({ _t: "event_alternative_proposal", eventId: "e", proposalId: "p", fromDeviceId: "f", kind: "counter" }) === null, "V counter without date/time rejected");
{
  const counter = { _t: "event_alternative_proposal", eventId: "e", proposalId: "p", fromDeviceId: "f", kind: "counter", counterDate: "2026-10-21", counterStartTime: "10:00" };
  ok(G.parseEventAlternativeProposal({ ...counter, occurrenceDate: "2026-10-20" })?.occurrenceDate === "2026-10-20", "G counter carries its occurrence date");
  ok(G.parseEventAlternativeProposal({ ...counter, occurrenceDate: "20.10.2026" }) === null, "G counter with a bad occurrence date rejected");
  const plain = G.parseEventAlternativeProposal(counter);
  ok(plain !== null && !("occurrenceDate" in plain), "G counter without occurrence date still accepted (older senders)");
}
ok(G.parseResyncOwnEvent({ eventId: "e", date: "2026-10-05x", startTime: "10:00", duration: "1h" }) === null, "V resync event with bad date rejected (#21)");
ok(G.parseResyncOwnEvent({ eventId: "e", date: "2026-10-05", startTime: "10:00", duration: "1h", title: "t" })?.title === "t", "V resync event ok");

// ── A: Anhang-Kopf ──────────────────────────────────────────────────────────
const head = { _t: "attachment_start", senderDeviceId: "s", attachmentId: "att-0123456789abcdef0123", mime: "image/jpeg", groupId: "g", totalChunks: 3 };
ok(G.parseAttachmentStart(head)?.totalChunks === 3, "A head ok");
ok(G.parseAttachmentStart({ ...head, totalChunks: 4e9 }) === null, "A 4e9 chunks rejected");
ok(G.parseAttachmentStart({ ...head, totalChunks: 1.5 }) === null, "A fractional chunks rejected");
ok(G.parseAttachmentStart({ ...head, attachmentId: "../x" }) === null, "A bad attachment id rejected");
ok(G.parseAttachmentStart({ ...head, mime: "<script>" }) === null, "A bad mime rejected");

// ── P: Verwalter-Antwort an der Leitung, eine Kennung ───────────────────────
store.clear();
CP.addOutboxEntry({ proposalId: "p1", childDeviceId: "kid", parentDeviceId: "mum", title: "Kino", date: "2026-10-08", startTime: "15:00", duration: "2h", createdAt: new Date().toISOString() });
const evil = CE.applyReceivedProposalResponse({ proposalId: "p1", parentDeviceId: "mallory", approved: true, eventId: "ev-m" }, "mallory");
ok(evil.filed === "not-yet" && CP.loadOutbox()[0].status !== "approved", "P answer from a non-asked guardian line is not applied (#5)");
const good = CE.applyReceivedProposalResponse({ proposalId: "p1", parentDeviceId: "mallory", parentName: "Mum", approved: true, eventId: "ev-mum" }, "mum");
const kidInv = CI.loadInvitations().find((i) => i.eventId === "ev-mum");
ok(kidInv && kidInv.organizerDeviceId === "mum" && kidInv.myStatus === "accepted", "P approved: child holds the guardian's event under its id, organizer from own outbox (#6)");
ok(CE.loadCalendarEvents().length === 0, "P …and no second unrelated copy");

// ── K / Listen ──────────────────────────────────────────────────────────────
ok(!TI.isTaskInviteConsistent({ taskId: "a", task: { id: "b" } }), "K envelope/task id mismatch rejected (e#1)");
ok(TI.isTaskInviteConsistent({ taskId: "a", task: { id: "a" } }), "K matching ids accepted");
ok(!TI.isListPeer({ invitedBy: "owner", invitedMembers: [{ deviceId: "m" }] }, "stranger"), "K list item from a non-member line is not known (e#13)");
ok(TI.isListPeer({ invitedBy: "owner", invitedMembers: [{ deviceId: "m" }] }, "m"), "K list member line is known");

// ── W: eine alte geparkte Terminanfrage haelt nichts mehr auf (3300g) ──────
{
  const ICH = "ich-geraet-0000000000000000";
  store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, displayName: "Ich" }));
  const raum = `${ICH}:wd-peer-legacy0000000`;
  let rsvps = 0;
  const manager = {
    peerSupportsHaveAsk: () => false,
    peerSupportsPlanAck: () => false,
    sendCalendarRsvp: async () => { rsvps += 1; return true; },
  };
  // Was eine Fassung vor 3300g geparkt hat — vorn in der Warteschlange.
  CI.addCalendarPending(raum, { kind: "slot_request", requestId: "r-alt", request: { _t: "slot_request", requestId: "r-alt" } });
  CI.addCalendarPending(raum, { kind: "rsvp", eventId: "ev-w", rsvp: { _t: "calendar_rsvp", eventId: "ev-w", status: "accepted" } });
  await CI.flushCalendarPendingQueue(manager, raum);
  const left = CI.loadCalendarPending(raum);
  ok(!left.some((i) => i.kind === "slot_request"), "W the old slot entry is gone, without a send");
  ok(rsvps === 1, "W …and the entry behind it went out (the room is not blocked)");
}

// ── G: abgetrenntes Stueck einer Serie (3195f) ─────────────────────────────
{
  ok(G.parseCalendarInvite({ ...invite, splitFrom: "ser-1" })?.splitFrom === "ser-1", "G invite carries the series it was split from");
  ok(G.parseCalendarInvite({ ...invite, splitFrom: 42 }) === null, "G invite with a splitFrom that is no id rejected");
  ok(!("splitFrom" in G.parseCalendarInvite(invite)), "G invite without splitFrom unchanged");
  const piece = { id: "piece", title: "Training", date: "2026-11-18", startTime: "18:00", duration: "1h", reminder: "none", color: "blue",
    organizerDeviceId: "org-split", splitFrom: "ser-split", invitees: [{ deviceId: "me", name: "Ich" }] };
  ok(CI.buildCalendarInviteMessage(piece, "me", "Ola", "org-split").splitFrom === "ser-split", "G the invite of a split piece names its series");
  CI.addInvitation({ eventId: "ser-split", title: "Training", date: "2026-11-03", startTime: "18:00", duration: "1h",
    organizerDeviceId: "org-split", organizerName: "Ola", rrule: "FREQ=WEEKLY;BYDAY=TU" });
  CI.updateRsvp("ser-split", "accepted");
  ok(CI.seriesInvitationOf("ser-split", "org-split")?.myStatus === "accepted", "G the series invitation is found from its organizer, with my answer");
  ok(CI.seriesInvitationOf("ser-split", "someone-else") === undefined, "G another sender naming the series finds nothing");
  ok(CI.seriesInvitationOf("nope", "org-split") === undefined, "G an unknown series finds nothing");
  ok(CI.seriesInvitationOf(undefined, "org-split") === undefined, "G no splitFrom, no series");
}

// ── G: Gegenvorschlag uebernehmen (Audit P6-3) ─────────────────────────────
{
  const series = { id: "ser", title: "Training", date: "2026-10-06", startTime: "18:00", duration: "1h", reminder: "none", color: "blue",
    rrule: "FREQ=WEEKLY;BYDAY=TU", exdates: ["2026-10-13"], invitees: [{ deviceId: "mia", name: "Mia" }] };
  const single = { id: "one", title: "Fest", date: "2026-10-20", endDate: "2026-10-22", startTime: "10:00", duration: "1h", reminder: "none", color: "blue",
    invitees: [{ deviceId: "mia", name: "Mia" }] };
  const prop = (over) => ({ proposalId: "p", eventId: "ser", fromDeviceId: "mia", fromName: "Mia", kind: "counter",
    counterDate: "2026-10-21", counterStartTime: "18:00", receivedAt: "2026-10-11T10:00:00Z", ...over });
  const evs = [series, single];
  ok(CA.altApplyState(evs, prop({ occurrenceDate: "2026-10-20" })) === "ok", "G series with a live occurrence: applicable");
  ok(CA.altApplyState(evs, prop({})) === "series", "G series without occurrence date: not applicable, says so");
  ok(CA.altApplyState(evs, prop({ occurrenceDate: "2026-10-13" })) === "gone", "G series occurrence already skipped: gone");
  ok(CA.altApplyState(evs, prop({ occurrenceDate: "2026-10-21" })) === "gone", "G a day that is no occurrence: gone");
  ok(CA.altApplyState(evs, prop({ eventId: "one" })) === "ok", "G single event from its invitee: applicable");
  ok(CA.altApplyState(evs, prop({ eventId: "one", fromDeviceId: "fremd" })) === "gone", "G single event from a non-invitee: gone");
  ok(CA.altApplyState(evs, prop({ eventId: "nix" })) === "gone", "G unknown event: gone");
}

if (failed) { console.log(`\n${failed} Pruefung(en) ROT`); process.exit(1); }
console.log("\nAlle Pruefungen gruen");
