// Skipped span days on the send side (3196a, audit P7-2, card 5.4.4).
//
// A skipped day of a span lives in `skipDays`, an excluded occurrence of a
// series in `exdates` — two pots, two meanings: before 3196 a skipped FIRST day
// sat in `exdates` and took the whole occurrence with it. day-wire-guard.smoke
// covers the parse side; this one covers what goes OUT and comes back:
//   • buildCalendarInviteMessage carries skipDays (with and without a series)
//     and never folds them into exdates;
//   • the received invitation, read back through invitationsToEvents and the
//     calendar's expansion, hides exactly the skipped day — a skipped first day
//     leaves the rest of the span standing;
//   • the resync both ways (my events to a peer, a peer's events back to it)
//     keeps skipDays, and both appliers store them.
//
// Mutant (tests/mutants/tests/skip-days-wire.smoke.mjs.patch): the invite
// builder drops skipDays -> red.
//
// Runs as:  npx tsx tests/skip-days-wire.smoke.mjs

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


const CI = await import("../src/app/lib/calendar-invitations.ts");
const G = await import("../src/app/lib/day-wire-guard.ts");
const CR = await import("../src/app/lib/calendar-resync.ts");
const CE = await import("../src/app/lib/calendar-events-store.ts");
const { expandEventSegments } = await import("../src/app/lib/event-span.ts");
// Card 5 (recurrence, series, day spans) runs in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { failed += 1; console.log(`✗ ${label}`); }
}

function iso(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const ME = "AL-TEST-ICH-3196";
const PEER = "AL-TEST-PEER-3196";
// A four-day span starting in two days; its FIRST day and its third day are skipped.
const D0 = iso(2), D1 = iso(3), D2 = iso(4), D3 = iso(5);
const spanEvent = {
  id: "ev-3196-span", title: "Klassenfahrt", date: D0, endDate: D3, startTime: "08:00", duration: "allday",
  reminder: "none", color: "blue", organizerDeviceId: ME, skipDays: [D0, D2],
  invitees: [{ deviceId: PEER, status: "accepted" }],
};

// ── Out: the invite builder ─────────────────────────────────────────────────
const msg = CI.buildCalendarInviteMessage(spanEvent, PEER, "Ich", ME);
ok(JSON.stringify(msg.skipDays) === JSON.stringify([D0, D2]), "invite carries the skipped span days");
ok(msg.exdates === undefined, "skipped days are not folded into exdates");

const seriesSpan = { ...spanEvent, id: "ev-3196-serie", rrule: "FREQ=WEEKLY;COUNT=3", exdates: [iso(9)] };
const msgSeries = CI.buildCalendarInviteMessage(seriesSpan, PEER, "Ich", ME);
ok(JSON.stringify(msgSeries.skipDays) === JSON.stringify([D0, D2]) && JSON.stringify(msgSeries.exdates) === JSON.stringify([iso(9)]),
  "series + span: skipDays and exdates travel side by side, each in its own pot");

// ── Back in: parse → store → calendar ───────────────────────────────────────
const parsed = G.parseCalendarInvite(JSON.parse(JSON.stringify(msg)));
ok(parsed && JSON.stringify(parsed.skipDays) === JSON.stringify([D0, D2]), "the receiver's guard keeps them");
CI.addInvitation({ ...parsed, title: parsed.title ?? "" });
const [shown] = CI.invitationsToEvents(CI.loadInvitations());
ok(shown && JSON.stringify(shown.skipDays) === JSON.stringify([D0, D2]), "the stored invitation hands them to the calendar");
const days = expandEventSegments(shown, iso(0), iso(10)).map((s) => s.date);
ok(JSON.stringify(days) === JSON.stringify([D1, D3]),
  `the calendar shows the span on the days not skipped, a skipped first day keeps the rest (${days.join(",")})`);

// ── Resync, direction 1: my events with the peer invited ────────────────────
store.clear();
CE.saveCalendarEvents([spanEvent]);
ok(CE.loadCalendarEvents().length === 1, "precondition: my span event is stored");
const packet = CR.buildCalendarResync({ peerId: PEER, myDeviceId: ME, myName: "Ich" });
ok(packet.invites.length === 1 && JSON.stringify(packet.invites[0].skipDays) === JSON.stringify([D0, D2]),
  "resync to the peer carries skipDays in the invite");
const addedInv = CR.applyResyncInvites({ invites: JSON.parse(JSON.stringify(packet.invites)), peerId: ME });
const back = CI.loadInvitations().find((i) => i.eventId === spanEvent.id);
ok(addedInv === 1 && back && JSON.stringify(back.skipDays) === JSON.stringify([D0, D2]),
  "the peer's applier stores the invitation with skipDays");

// ── Resync, direction 2: the peer holds my event as an invitation ───────────
store.clear();
CI.addInvitation({
  eventId: "ev-3196-own", title: "Klassenfahrt", date: D0, endDate: D3, startTime: "08:00", duration: "allday",
  organizerDeviceId: ME, organizerName: "Ich", skipDays: [D0, D2],
});
const packet2 = CR.buildCalendarResync({ peerId: ME, myDeviceId: PEER, myName: "Peer" });
ok(packet2.own.length === 1 && JSON.stringify(packet2.own[0].skipDays) === JSON.stringify([D0, D2]),
  "resync back to the organizer carries skipDays in the own-event item");
store.clear();
const created = CR.applyResyncOwnEvents({ events: JSON.parse(JSON.stringify(packet2.own)), peerId: PEER, peerName: "Peer", myDeviceId: ME });
const restored = CE.loadCalendarEvents().find((e) => e.id === "ev-3196-own");
ok(created === 1 && restored && JSON.stringify(restored.skipDays) === JSON.stringify([D0, D2]) && restored.exdates === undefined,
  "the organizer's applier restores the event with skipDays, not exdates");

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
