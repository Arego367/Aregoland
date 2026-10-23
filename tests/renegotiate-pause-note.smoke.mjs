// 3630c — the renegotiate loop says why it stands still
// (renegotiate-ladder.ts, used by p2p-manager.ts `scheduleRenegotiate`).
//
// THE FINDING (diagnose #124, #119, 22.10.): after `peer state disconnected`
// only `try=1`/`try=2`, then 40 min (#124) / 15 min (#119) of nothing. The
// loop had not ended: #124's app was hidden and frozen (try=2 came 124 s late),
// #119's other side had left the room. Neither showed in the log.
//
// HOLDS:
//   N1  a try on time carries no note
//   N2  a try 124 s late says how late and that the app slept
//   N3  a dead signaling line pauses with its reason
//   N4  an empty room pauses with its reason
//   N5  an unknown room size and an open line do not pause (fail-open, 740)
//
// Runs as:  npx tsx tests/renegotiate-pause-note.smoke.mjs

import { renegotiateLateNote, renegotiatePauseNote } from "../src/app/lib/renegotiate-ladder.ts";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

ok(renegotiateLateNote(40) === "", "N1 a try on time carries no note");
ok(renegotiateLateNote(124_000).includes("late=124s"), `N2 a late try says so (${renegotiateLateNote(124_000)})`);
ok(/line down/.test(renegotiatePauseNote({ lineOpen: false, peersInRoom: 1 }) ?? ""), "N3 a dead line pauses with its reason");
ok(/left the room/.test(renegotiatePauseNote({ lineOpen: true, peersInRoom: 0 }) ?? ""), "N4 an empty room pauses with its reason");
ok(renegotiatePauseNote({ lineOpen: true, peersInRoom: undefined }) === null
  && renegotiatePauseNote({ lineOpen: true, peersInRoom: 1 }) === null, "N5 unknown size / someone there: no pause");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
