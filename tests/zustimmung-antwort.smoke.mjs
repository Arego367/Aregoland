// Die Antwort übers Zustimmungs-Tor erreicht den Organisator (1988 — P16).
//
// THE DEFECT. The calendar handler of the share-consent gate answered an
// invitation only locally: „Annehmen" and „Ablehnen" called `updateRsvp`, which
// reaches my own devices and nobody else. No answer order was parked, so the
// organizer saw „Ausstehend" forever and the invitee saw no line at all. The
// conflict dialog's „Absagen" did send, but under the display id
// `invite-<eventId>`: no invitation matched it locally, the organizer found no
// appointment under it, and the answer line (`answer:<eventId>`) never showed it.
//
// WHAT IS DRIVEN. The REAL calendar share handler (`calendar-share.ts`) through
// the REAL gate (`share-consent.ts`), and the REAL conflict decline
// (`calendar-conflict-actions.ts`). The outbox listener is the REAL `onSendRsvp`
// cut out of `use-calendar-sync-outbox.ts` and run over the REAL pending store —
// only the manager's send and the wake are stand-ins. The measurement is what
// lies in the queue toward the organizer and in the sending ledger (Card 0.89).
//
// COUNTER-PROBES. An invitation already answered sends nothing on „Annehmen"
// (the `pending` guard); a prompt cleared by a device sync
// (`reconcilePendingShares`) sends nothing and changes nothing; an own
// appointment in the conflict dialog still takes the invitee branch.
//
// MUTANTS (each alone, measured 2026-09-26):
//   M1 `onAccept` removed from calendar-share.ts        -> RED A1
//   M2 `answerInvitation` in onDecline removed          -> RED A2 (no order)
//   M3 the `pending` guard in onAccept removed          -> RED A3
//   M4 `handler?.onAccept?.(…)` moved into reconcile    -> RED A4
//   M5 `.replace("invite-", "")` dropped in the conflict decline -> RED B1
//   M6 guardian auto-accept back to `updateRsvp` (use-p2p-handlers) -> RED C
//   M7 its `rec.myStatus === 'pending'` guard removed   -> RED C (second send)
//
// Runs as:  npx tsx tests/zustimmung-antwort.smoke.mjs
import { cut, drive, spy, settle, importsFor } from "./harness/source-reader.mjs";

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

const { addCalendarPending, loadCalendarPending, loadInvitations, addInvitation, updateRsvp } = await import("../src/app/lib/calendar-invitations.ts");
const { gateIncomingShare, acceptPendingShare, declinePendingShare, reconcilePendingShares, loadPendingShares } = await import("../src/app/lib/share-consent.ts");
await import("../src/app/lib/calendar-share.ts");
const { declineConflictEvent } = await import("../src/app/lib/calendar-conflict-actions.ts");
const { readSending, answerSending } = await import("../src/app/lib/sending-ledger.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`ok: ${msg}`); else { failed++; console.log(`FAIL: ${msg}`); } };

const ICH = "aaaaaaaaaaaaaaaaaaaaaaaa";
const ORGA = "dddddddddddddddddddddddd";
const BEA = "bbbbbbbbbbbbbbbbbbbbbbbb";
const ROOM = deriveRoomId(ICH, ORGA);

// ── The real outbox listener, over the real pending store ────────────────────
const OUTBOX = "src/app/hooks/use-calendar-sync-outbox.ts";
const sender = cut(OUTBOX, "onSendRsvp");
ok(!!sender.node, "precondition: the outbox's onSendRsvp is there");
const log = [];
const run = drive(sender.text, {
  ...(await importsFor(OUTBOX, ["deriveRoomId", "makeAckId"])),
  myDeviceId: ICH, myName: "Ich",
  addCalendarPending,
  manager: { sendCalendarRsvp: spy("manager.sendCalendarRsvp", async () => false, log) },
  wakePeer: spy("wakePeer", () => {}, log),
}, { log, name: OUTBOX });
globalThis.addEventListener("aregoland-send-calendar-rsvp", (e) => { run.value(e); });

function fresh() {
  store.clear();
  log.length = 0;
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
}
const invite = (eventId) => ({
  eventId, title: "Zahnarzt", date: "2026-10-10", startTime: "09:00", duration: "1h",
  organizerDeviceId: ORGA, organizerName: "Orga",
});
/** Park a prompt the way the receiving branch does (a contact that is no guardian). */
function park(eventId) {
  const verdict = gateIncomingShare({ kind: "calendar", objectId: eventId, fromDeviceId: ORGA, peerId: ORGA, title: "Zahnarzt", payload: { invite: invite(eventId) } });
  return loadPendingShares().find((s) => s.objectId === eventId && verdict === "held");
}
const answers = () => loadCalendarPending(ROOM).filter((o) => o.kind === "rsvp");
const statusOf = (eventId) => loadInvitations().find((i) => i.eventId === eventId)?.myStatus;

// ── A1: „Annehmen" parks the acceptance for the organizer ────────────────────
fresh();
{
  const share = park("ev-1");
  ok(!!share, "precondition: the invitation is held at the gate");
  acceptPendingShare(share.id);
  await settle();
  const a = answers();
  ok(a.length === 1 && a[0].eventId === "ev-1" && a[0].rsvp.status === "accepted",
     `A1 an acceptance order for the organizer lies in the queue (${JSON.stringify(a.map((o) => [o.eventId, o.rsvp?.status]))})`);
  ok(statusOf("ev-1") === "accepted", "A1 …and the invitation stands as accepted");
  ok(!!readSending(answerSending("ev-1"))?.parked?.[ORGA], "A1 …and the answer line knows the organizer (Card 0.89)");
}

// ── A2: „Ablehnen" parks the decline ─────────────────────────────────────────
fresh();
{
  const share = park("ev-2");
  declinePendingShare(share.id);
  await settle();
  const a = answers();
  ok(a.length === 1 && a[0].eventId === "ev-2" && a[0].rsvp.status === "declined",
     `A2 a decline order for the organizer lies in the queue (${a.length})`);
  ok(statusOf("ev-2") === "declined", "A2 …and the invitation stands as declined");
}

// ── A3: the pending guard — an already answered invitation sends nothing ─────
fresh();
{
  const share = park("ev-3");
  // Answered on a sister device, synced here before this prompt was tapped.
  addInvitation(invite("ev-3"));
  updateRsvp("ev-3", "declined");
  ok(statusOf("ev-3") === "declined", "precondition: the invitation is already declined");
  acceptPendingShare(share.id);
  await settle();
  ok(answers().length === 0, `A3 accepting an already answered invitation parks nothing (${answers().length})`);
  ok(statusOf("ev-3") === "declined", "A3 …and the given answer stays");
  ok(!log.some((e) => e.call && e.name === "manager.sendCalendarRsvp"), "A3 …and nothing is sent");
}

// ── A4: a device sync clearing the prompt is no answer ───────────────────────
fresh();
{
  park("ev-4");
  addInvitation(invite("ev-4")); // synced from a sister device, still unanswered
  reconcilePendingShares();
  await settle();
  ok(loadPendingShares().length === 0, "precondition: reconcile cleared the prompt");
  ok(answers().length === 0, `A4 a reconcile parks no answer (${answers().length})`);
  ok(statusOf("ev-4") === "pending", `A4 …and the invitation stays unanswered (${statusOf("ev-4")})`);
}

// ── B1: the conflict decline of an invited appointment ───────────────────────
fresh();
{
  addInvitation(invite("ev-5"));
  const display = { id: "invite-ev-5", title: "Zahnarzt", date: "2026-10-10", startTime: "09:00", duration: "1h", reminder: "none", color: "purple", organizerDeviceId: ORGA };
  const way = declineConflictEvent(display, ICH, () => "p-1");
  await settle();
  const a = answers();
  ok(way === "answer", `B1 an invited appointment takes the answer branch (${way})`);
  ok(a.length === 1 && a[0].eventId === "ev-5" && a[0].rsvp.eventId === "ev-5" && a[0].rsvp.status === "declined",
     `B1 the answer order carries the bare eventId (${JSON.stringify(a.map((o) => o.eventId))})`);
  ok(statusOf("ev-5") === "declined", `B1 …and the invitation stands as declined (${statusOf("ev-5")})`);
  ok(!!readSending(answerSending("ev-5"))?.parked?.[ORGA], "B1 …and the answer line shows it");
}

// ── B2: an own appointment still declines to its invitees ────────────────────
fresh();
{
  const alt = [];
  globalThis.addEventListener("aregoland-send-event-alternative-proposal", (e) => alt.push(e.detail));
  const own = { id: "ev-6", title: "Grillen", date: "2026-10-10", startTime: "18:00", duration: "1h", reminder: "none", color: "purple", organizerDeviceId: ICH, invitees: [{ deviceId: BEA, displayName: "Bea", status: "pending" }] };
  const way = declineConflictEvent(own, ICH, () => "p-2");
  ok(way === "to-invitees", `B2 an own appointment takes the invitee branch (${way})`);
  ok(alt.length === 1 && alt[0].targetDeviceId === BEA && alt[0].eventId === "ev-6" && alt[0].kind === "decline",
     "B2 …and the decline goes to the invitee");
  ok(answers().length === 0 && loadCalendarPending(deriveRoomId(ICH, BEA)).filter((o) => o.kind === "rsvp").length === 0,
     "B2 …and no answer is parked");
}

// ── C: an invitation from the own guardian is accepted AND answered (1988h) ──
// Driven: the real `manager.onCalendarInvite` callback, cut out of the hook,
// with the real gate, the real guardian check and the real store behind it.
// The answer the child's device parks is then filed on the guardian's side by
// the real `applyReceivedRsvp` — the guardian's view is what is measured.
{
  const HOOK = "src/app/hooks/use-p2p-handlers.ts";
  const handler = cut(HOOK, { callArg: "manager.onCalendarInvite" });
  ok(!!handler.node, "precondition: the invitation handler is there");
  const real = await importsFor(HOOK, [
    "gateIncomingShare", "addInvitation", "loadInvitations", "answerInvitation", "updateRsvp",
    "isSenderMyGuardian", "getPeerIdFromRoomId", "loadIdentity", "FILED", "neverFiled",
  ]);
  const hlog = [];
  const run = drive(handler.text, {
    ...real,
    decideNotif: () => ({ show: false }),
    setToast: () => {},
  }, { log: hlog, name: HOOK });
  const { applyReceivedRsvp, CALENDAR_EVENTS_KEY, loadCalendarEvents } = await import("../src/app/lib/calendar-events-store.ts");
  const sends = () => log.filter((e) => e.call && e.name === "manager.sendCalendarRsvp").length;
  const wire = { ...invite("ev-7"), eventId: "ev-7" };

  fresh();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk", displayName: "Kind", is_child: true, guardians: [ORGA] }));
  localStorage.setItem("aregoland_guardian_anchors", JSON.stringify([{ id: ORGA, updatedAt: "2026-01-01T00:00:00Z" }]));
  const verdict = run.value(ROOM, wire);
  await settle();
  const a = answers();
  ok(verdict?.filed === "yes" || verdict === real.FILED, `C the guardian's invitation is filed (${JSON.stringify(verdict)})`);
  ok(statusOf("ev-7") === "accepted", `C …and stands as accepted on the child's device (${statusOf("ev-7")})`);
  ok(a.length === 1 && a[0].eventId === "ev-7" && a[0].rsvp.status === "accepted",
     `C …and the acceptance lies in the queue toward the guardian (${a.length})`);
  ok(!!readSending(answerSending("ev-7"))?.parked?.[ORGA], "C …and the answer line knows the guardian (Card 0.89)");
  ok(sends() === 1, `C …and it is sent once (${sends()})`);

  // Re-send of the same invitation: the pending guard holds — no second answer.
  run.value(ROOM, wire);
  await settle();
  ok(sends() === 1, `C a re-sent invitation sends no second answer (${sends()} sends)`);
  ok(answers().length === 1, "C …and the queue still holds exactly one answer");

  // The guardian's side: the answer the child parked, filed by the real store.
  const rsvp = a[0]?.rsvp;
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ORGA, keyType: "jwk" }));
  localStorage.setItem(CALENDAR_EVENTS_KEY, JSON.stringify([{
    id: "ev-7", title: "Zahnarzt", date: "2026-10-10", startTime: "09:00", duration: "1h",
    reminders: [], organizerDeviceId: ORGA, updatedAt: "2026-01-01T00:00:00.000Z",
    invitees: [{ deviceId: ICH, displayName: "Kind", status: "pending" }],
  }]));
  const filed = rsvp ? applyReceivedRsvp(rsvp, ICH) : null;
  const seen = loadCalendarEvents()[0]?.invitees?.find((i) => i.deviceId === ICH)?.status;
  ok(filed?.filed === "yes" && seen === "accepted", `C the guardian's view shows the child as accepted (${filed?.filed}, ${seen})`);

  // Counter-probe: an invitation from a contact who is no guardian is held, answers nothing.
  fresh();
  const before = sends();
  const held = run.value(deriveRoomId(ICH, BEA), { ...invite("ev-8"), organizerDeviceId: BEA });
  await settle();
  ok(loadPendingShares().some((p) => p.objectId === "ev-8") && answers().length === 0 && sends() === before,
     `C counter-probe: a non-guardian's invitation is held and answers nothing (${JSON.stringify(held)})`);
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} Fehler`);
process.exit(failed === 0 ? 0 : 1);
