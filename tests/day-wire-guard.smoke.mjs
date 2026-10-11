// Eingangs-Pruefung und Absender-Bindung der Tag-Pakete (2944c #2/#5/#6/#7/#8/#19/#21,
// 2944e #1/#2/#10/#13).
//
// WAS DIESER LAUF ZUSICHERT:
//   V   Jede Sorte weist kaputte Form ab (fehlendes Datum/Uhrzeit, Objekt statt
//       Text, leere/zu viele Fenster, kaputte Serie) und kuerzt Freitext.
//   S   Terminanfrage: nur vom Steller-Konto an der Leitung; eine liegende
//       Anfrage wird von fremder Leitung nicht ueberschrieben; Rueckzug nur vom
//       Steller; Rueckzug ist terminal auch gegen eine spaete Antwort.
//   P   Verwalter-Antwort: nur vom gefragten Verwalter an der Leitung; mit
//       Termin-Kennung liegt beim Kind DERSELBE Termin (Einladung, zugesagt).
//   T   Zugesagte Terminanfrage: beide Seiten, eine Kennung.
//   A   Anhang-Kopf: Kennung, Stueck-Zahl, Mime geprueft.
//   K   Aufgaben-Einladung: Huelle und Aufgabe nennen dieselbe Kennung.
//   W   Rueckzug (2944ab): eine Gegenseite ohne `slotWithdrawCapable` bekommt
//       NICHTS (sonst Chat-Text bei jedem Nachsenden) und der Eintrag geht;
//       unbekannt bleibt er liegen; angesagt geht er hinaus.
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
const SR = await import("../src/app/lib/slot-requests.ts");
const CE = await import("../src/app/lib/calendar-events-store.ts");
const CI = await import("../src/app/lib/calendar-invitations.ts");
const CP = await import("../src/app/lib/calendar-proposals.ts");
const TI = await import("../src/app/lib/task-invitations.ts");
const CA = await import("../src/app/lib/calendar-conflict-actions.ts");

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

const req = { _t: "slot_request", requestId: "r1", requesterDeviceId: "alice", requesterName: "A", candidates: [{ date: "2026-10-06", start: "10:00", end: "11:00" }] };
ok(G.parseSlotRequest(req)?.candidates.length === 1, "V slot request ok");
ok(G.parseSlotRequest({ ...req, candidates: undefined }) === null, "V slot request without candidates rejected");
ok(G.parseSlotRequest({ ...req, candidates: [] }) === null, "V slot request with empty candidates rejected");
ok(G.parseSlotRequest({ ...req, candidates: Array.from({ length: 21 }, () => req.candidates[0]) }) === null, "V slot request with 21 candidates rejected");
ok(G.parseSlotRequest({ ...req, candidates: [{ date: "2026-10-06", start: "11:00", end: "10:00" }] }) === null, "V slot candidate end before start rejected");
ok(G.parseSlotResponse({ _t: "slot_response", requestId: "r1", responderDeviceId: "b", kind: "accept" }) === null, "V accept without slot rejected");
const accepted = G.parseSlotResponse({ _t: "slot_response", requestId: "r1", responderDeviceId: "b", kind: "accept", chosenSlot: req.candidates[0], eventId: "ev-x" });
ok(accepted?.eventId === "ev-x", "V accept carries eventId (#8)");
ok(G.parseSlotResponse({ _t: "slot_response", requestId: "r1", responderDeviceId: "b", kind: "decline", eventId: "ev-x" })?.eventId === undefined, "V decline never carries an eventId");
ok(G.parseSlotWithdraw({ _t: "slot_withdraw", requestId: "r1" }) === null, "V withdraw without requester rejected");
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

// ── S: Terminanfrage an der Leitung ─────────────────────────────────────────
store.clear();
const base = { requestId: "r1", requesterDeviceId: "alice", requesterName: "A", candidates: req.candidates };
ok(SR.receiveSlotRequest(base, "mallory") === "unproven", "S request claiming alice over mallory's line refused");
ok(SR.loadSlotRequests().length === 0, "S …and nothing stored");
ok(SR.receiveSlotRequest(base, "alice") === "filed", "S request from alice's line filed");
ok(SR.receiveSlotRequest({ ...base, requesterDeviceId: "mallory", candidates: [{ date: "2026-10-07", start: "08:00", end: "09:00" }] }, "mallory") === "foreign", "S same id from another sender is foreign");
ok(SR.loadSlotRequests()[0].candidates[0].date === "2026-10-06", "S …and the stored windows stay");
ok(!SR.isSlotAnswerFromCounterpart("r1", "mallory") && SR.isSlotAnswerFromCounterpart("r1", "alice"), "S only the requester answers a received request");
ok(SR.receiveSlotWithdraw({ requestId: "r1", requesterDeviceId: "mallory" }, "mallory") === "foreign", "S withdraw by another sender is foreign");
ok(SR.receiveSlotWithdraw({ requestId: "r1", requesterDeviceId: "alice" }, "alice") === "filed", "S withdraw by requester filed");
ok(SR.loadSlotRequests()[0].status === "withdrawn", "S …status withdrawn");
SR.updateSlotRequestStatus("r1", "accepted", req.candidates[0]);
ok(SR.loadSlotRequests()[0].status === "withdrawn", "S withdrawn stays terminal against a late answer (#7)");
ok(SR.receiveSlotWithdraw({ requestId: "nope", requesterDeviceId: "alice" }, "alice") === "none", "S withdraw for unknown request -> none");

// ── T: zugesagte Terminanfrage = ein Termin auf beiden Seiten ───────────────
store.clear();
SR.addSlotOutboxEntry({ requestId: "r2", recipientDeviceId: "bob", recipientName: "Bob", candidates: req.candidates, note: "Kaffee" });
// Bob (andere Seite) sagt zu und legt seinen Termin an:
const bobEventId = CE.addAcceptedSlotEvent({ slot: req.candidates[0], myDeviceId: "bob", peerDeviceId: "me", peerName: "Me" });
const bobEv = CE.loadCalendarEvents().find((e) => e.id === bobEventId);
ok(bobEv && bobEv.date === "2026-10-06" && bobEv.startTime === "10:00" && bobEv.duration === "1h" && bobEv.invitees[0].status === "accepted", "T acceptor gets a real event with the counterpart accepted");
ok(/^[0-9a-f-]{36}$/.test(bobEventId), "T event id is a random UUID (#17)");
// Bei mir kommt die Zusage an:
store.delete(CE.CALENDAR_EVENTS_KEY);
SR.updateSlotOutboxStatus("r2", "accepted", req.candidates[0]);
ok(CE.applyAcceptedSlotEvent({ requestId: "r2", eventId: bobEventId, slot: req.candidates[0], organizerDeviceId: "bob", organizerName: "Bob" }), "T requester files the acceptor's event");
const inv = CI.loadInvitations().find((i) => i.eventId === bobEventId);
ok(inv && inv.organizerDeviceId === "bob" && inv.myStatus === "accepted" && inv.note === "Kaffee", "T …as bob's invitation under the SAME id, accepted");
CE.applyAcceptedSlotEvent({ requestId: "r2", eventId: bobEventId, slot: req.candidates[0], organizerDeviceId: "bob", organizerName: "Bob" });
ok(CI.loadInvitations().filter((i) => i.eventId === bobEventId).length === 1, "T a repeated answer adds no second copy");
SR.addSlotOutboxEntry({ requestId: "r3", recipientDeviceId: "bob", recipientName: "Bob", candidates: req.candidates });
SR.updateSlotOutboxStatus("r3", "withdrawn");
SR.updateSlotOutboxStatus("r3", "accepted", req.candidates[0]);
ok(!CE.applyAcceptedSlotEvent({ requestId: "r3", eventId: "ev-late", slot: req.candidates[0], organizerDeviceId: "bob", organizerName: "Bob" }), "T a withdrawn request gets no event");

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

// ── W: Rueckzug nur an eine Gegenseite, die ihn kennt (2944ab) ─────────────
{
  const ICH = "ich-geraet-0000000000000000";
  store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, displayName: "Ich" }));
  const withdrawFlush = async (support) => {
    const raum = `${ICH}:wd-peer-${String(support).padEnd(13, "0")}`;
    let sent = 0;
    const manager = {
      peerSupportsHaveAsk: () => false,
      peerSupportsPlanAck: () => true,
      slotWithdrawSupport: async () => support,
      sendSlotWithdraw: async () => { sent += 1; return true; },
    };
    CI.addCalendarPending(raum, { kind: "slot_withdraw", requestId: "rw", ackId: "ob-rw", withdraw: { _t: "slot_withdraw", requestId: "rw", requesterDeviceId: ICH, _ob: "ob-rw" } });
    await CI.flushCalendarPendingQueue(manager, raum);
    return { sent, left: CI.loadCalendarPending(raum).length };
  };
  const old = await withdrawFlush(false);
  ok(old.sent === 0 && old.left === 0, "W old peer gets no slot_withdraw, entry cleared (local-only withdrawal)");
  const unknown = await withdrawFlush(null);
  ok(unknown.sent === 0 && unknown.left === 1, "W unknown peer: nothing sent, entry kept for the next run");
  const fresh = await withdrawFlush(true);
  ok(fresh.sent === 1 && fresh.left === 1, "W capable peer: sent, entry waits for its receipt");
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
