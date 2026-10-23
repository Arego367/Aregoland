// 2998b (+ 2998j) / 3006a — the „Jetzt ausweisen" button is no dead button.
//
// 2998a: the live app sent a proof the server no longer took; the notice kept
// asking for a confirmation that changed nothing, and its button silently did
// the same again. 2998b gave the state a cause (`touch` = no signature was
// made, `other` = signed and refused / no touch needed) and a running reproof
// that ends at the next `auth_ok` or after a ceiling; 2998j keeps the running
// label for a minimum time and remembers a failed attempt.
//
// HOLDS (real `identity-proof-state.ts`, fake clock):
//   P1  an unproven `auth_ok` raises the notice with its cause, and fires
//   P2  the same missing state with a different cause fires again (the text
//       must switch from „confirm" to „refused")
//   P3  the button starts a reproof: running, event + reprove request fired
//   P4  a second tap while running sends no second reprove request
//   P5  a proven `auth_ok` ends the run and clears the notice at once
//   P6  a refusal during the run keeps „running" its minimum time, then ends
//       it as failed — state (missing, cause) updates right away
//   P7  no answer at all: the run ends after the ceiling (75 s), not never
//   P8  sign-out resets everything, also a running reproof
//   P9  nothing changed → no event (anchor against an event loop)
//   P10 3577: a line without proof logs in again when the app comes to the front
//       (never while a run from the notice waits, never once proven)
//   P11 3644: a login without our own proof on a touch-free key is tried again
//       on a timer that backs off; never after a refused proof, never on a touch key
//
// Runs as:  npx tsx tests/identity-reproof-state.smoke.mjs

const events = [];
globalThis.window = globalThis;
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
if (typeof globalThis.Event === "undefined") globalThis.Event = class Event { constructor(type) { this.type = type; } };

// fake clock
let clock = 1_000_000;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [clock])); }
  static now() { return clock; }
};
let seq = 0;
const timers = new Map();
globalThis.setTimeout = (fn, ms = 0) => { const id = ++seq; timers.set(id, { at: clock + ms, fn }); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
function advance(ms) {
  const target = clock + ms;
  for (;;) {
    let next = null;
    for (const [id, t] of timers) if (t.at <= target && (!next || t.at < next[1].at)) next = [id, t];
    if (!next) break;
    timers.delete(next[0]);
    clock = Math.max(clock, next[1].at);
    next[1].fn();
  }
  clock = target;
}

const s = await import("../src/app/lib/identity-proof-state.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const changed = () => events.filter((e) => e === s.IDENTITY_PROOF_EVENT).length;
const reproves = () => events.filter((e) => e === s.IDENTITY_REPROVE_EVENT).length;

// P1
s.noteAuthProven(false, "touch");
ok(s.isIdentityProofMissing() && s.identityProofMissingCause() === "touch" && changed() === 1,
  "P1 unproven auth_ok → notice with cause „touch\", one event");

// P2
s.noteAuthProven(false, "other");
ok(s.identityProofMissingCause() === "other" && changed() === 2,
  `P2 same missing state, new cause „other\" → cause switches and fires (${changed()})`);

// P3
events.length = 0;
s.requestIdentityReproof();
ok(s.isIdentityReproofRunning(), "P3 the button starts a running reproof");
ok(changed() === 1 && reproves() === 1, `P3 … fires the change event and one reprove request (${changed()}/${reproves()})`);
ok(!s.didIdentityReproofFail(), "P3 … and a new run is not marked failed");

// P4
s.requestIdentityReproof();
ok(reproves() === 1, `P4 a second tap while running sends no second request (${reproves()})`);

// P5
events.length = 0;
advance(200);
s.noteAuthProven(true);
ok(!s.isIdentityReproofRunning() && !s.isIdentityProofMissing() && !s.didIdentityReproofFail(),
  "P5 proven auth_ok → run ended, notice gone, not failed");
ok(changed() === 1, `P5 … with one event (${changed()})`);

// P6
s.noteAuthProven(false, "touch");
events.length = 0;
s.requestIdentityReproof();
advance(150);
s.noteAuthProven(false, "other");
ok(s.isIdentityProofMissing() && s.identityProofMissingCause() === "other",
  "P6 refusal during the run: state and cause update at once");
ok(s.isIdentityReproofRunning(), "P6 … but „running\" stays visible for its minimum time");
advance(1_000);
ok(s.isIdentityReproofRunning(), "P6 … still running 1.15 s after the tap");
const beforeEnd = changed();
advance(500);
ok(!s.isIdentityReproofRunning(), "P6 … ended once 1.5 s have passed");
ok(s.didIdentityReproofFail(), "P6 … marked as failed");
ok(changed() === beforeEnd + 1, "P6 … and the end fires an event");
// a further tap clears the failed mark
s.requestIdentityReproof();
ok(!s.didIdentityReproofFail() && s.isIdentityReproofRunning(), "P6 a new tap clears the failed mark");

// P7
advance(74_000);
ok(s.isIdentityReproofRunning(), "P7 anchor: no answer after 74 s → still running");
advance(1_500);
ok(!s.isIdentityReproofRunning(), "P7 no answer at all → the run ends after the 75 s ceiling");
ok(s.didIdentityReproofFail(), "P7 … as failed while the proof is still missing");

// P8
s.requestIdentityReproof();
events.length = 0;
s.resetIdentityProofState();
ok(!s.isIdentityProofMissing() && !s.isIdentityReproofRunning() && !s.didIdentityReproofFail()
  && s.identityProofMissingCause() === "touch", "P8 sign-out resets missing, running, failed and cause");
ok(changed() === 1, `P8 … with one event (${changed()})`);
ok(timers.size === 0, `P8 … and no timer left behind (${timers.size})`);

// P9
events.length = 0;
s.noteAuthProven(true);
s.resetIdentityProofState();
s.noteAuthProven(false, "touch");
s.noteAuthProven(false, "touch");
ok(changed() === 1, `P9 anchor: unchanged state fires nothing (${changed()} events for one real change)`);

// P10 (3577)
s.resetIdentityProofState();
ok(!s.proofRetryDueOnForeground(), "P10 proven line: no fresh login on foreground");
s.noteAuthProven(false, "touch");
ok(s.proofRetryDueOnForeground(), "P10 line without proof: the foreground logs in again");
s.requestIdentityReproof();
ok(!s.proofRetryDueOnForeground(), "P10 … but not while a run from the notice waits for its answer");
s.noteAuthProven(true);
ok(!s.proofRetryDueOnForeground(), "P10 … and not once the proof went through");

// P11 (3644)
const delay = (o) => s.unprovenReloginDelay({ proven: false, sentProof: false, needsTouch: false, attempt: 0, ...o });
ok(delay({}) === 5_000, "P11 no proof sent on a touch-free key: logs in again after 5 s");
ok(delay({ attempt: 1 }) === 15_000 && delay({ attempt: 2 }) === 60_000, "P11 … then backs off");
ok(delay({ attempt: 9 }) === 5 * 60_000, "P11 … and repeats its last wait (5 min), no faster loop");
ok(delay({ sentProof: true }) === null, "P11 a proof the server refused is not repeated on a timer");
ok(delay({ needsTouch: true }) === null, "P11 a touch key waits for the human (notice, foreground)");
ok(delay({ proven: true }) === null, "P11 a proven line logs in no more");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
