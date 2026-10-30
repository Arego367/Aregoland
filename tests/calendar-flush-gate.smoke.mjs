// 4098 (3642au item 1 and 3): the calendar flush asks what every queue of the
// pot asks before it resends — RECOGNITION BEFORE DELIVERY (`mayIDeliver`,
// 1817k) and THE BRAKE (`takeBrakeTurn`, 1817f) — in the order of the core's
// resend door (`Resender::gate`: trying ended → may I deliver → brake →
// spacing), and every kind resends through the resend door (`resendFromQueue`),
// which spaces it.
//
//   G1 the creator's own entry goes out (counter-probe: the drive sends)
//   G2 a sister device (same person, no attested introduction to the target)
//      does NOT send an entry another device made — the recipient could not
//      attribute it and would see a stranger
//   G3 after another own device just tried an entry, this one sits the round out
//   G4 a second run right after the first does not resend the answer (the
//      door's spacing, 15 s), though the four feature kinds pass no Ausweis
//
// Runs as:  npx tsx tests/calendar-flush-gate.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const HANDY = "a1a1a1a1a1a1a1a1a1a1a1a1";
const TABLET = "a2a2a2a2a2a2a2a2a2a2a2a2";
const ZIEL = "bbbbbbbbbbbbbbbbbbbbbbbb";
const alsGeraet = (id) => localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: id, keyType: "jwk" }));
const raum = (me) => [me, ZIEL].sort().join(":");

alsGeraet(HANDY);
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const q = await import("../src/app/lib/delivery-queue.ts");
const { addCalendarPending, flushCalendarPendingQueue, loadCalendarPending } = await import("../src/app/lib/calendar-invitations.ts");

const sent = [];
const manager = {
  peerSupportsHaveAsk: () => false,
  peerSupportsPlanAck: () => true,
  sendCalendarInvite: async () => { sent.push("invite"); return true; },
  sendCalendarInviteCancel: async () => { sent.push("cancel"); return true; },
  sendCalendarRsvp: async (_r, m) => { sent.push(`rsvp:${m.eventId}`); return true; },
  sendCalendarProposal: async (_r, m) => { sent.push(`proposal:${m.proposalId}`); return true; },
  sendCalendarProposalResponse: async () => { sent.push("response"); return true; },
  sendEventAlternativeProposal: async () => { sent.push("alternative"); return true; },
};
const run = async (me) => { sent.length = 0; alsGeraet(me); await flushCalendarPendingQueue(manager, raum(me)); alsGeraet(HANDY); return [...sent]; };

addCalendarPending(raum(HANDY), { kind: "rsvp", eventId: "e1", ackId: "ob-1", rsvp: { _t: "calendar_rsvp", eventId: "e1", status: "accepted", _ob: "ob-1" } });
ok(loadCalendarPending(raum(HANDY)).length === 1, "precondition: the answer waits in the handy's queue");

const g2 = await run(TABLET);
ok(g2.length === 0, `G2: the sister device does not send the handy's entry (sent: ${g2.join(", ") || "nothing"})`);

const g1 = await run(HANDY);
ok(g1.includes("rsvp:e1"), `G1: the creator sends its own entry (sent: ${g1.join(", ") || "nothing"})`);

const g4 = await run(HANDY);
ok(!g4.includes("rsvp:e1"), `G4: right after, the door's spacing holds the answer back (sent: ${g4.join(", ") || "nothing"})`);

addCalendarPending(raum(HANDY), { kind: "proposal", proposalId: "p1", ackId: "ob-2", proposal: { _t: "calendar_proposal", proposalId: "p1", _ob: "ob-2" } });
alsGeraet(TABLET);
q.noteAttempt(ZIEL, "ob-2");
alsGeraet(HANDY);
const g3 = await run(HANDY);
ok(!g3.includes("proposal:p1"), `G3: another own device just tried — this one sits the round out (sent: ${g3.join(", ") || "nothing"})`);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\ncalendar-flush-gate: all green");
