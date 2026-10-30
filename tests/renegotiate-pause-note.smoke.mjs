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
//   N6  4120: a room refused on the open line pauses with the refusal — a
//       re-offer there goes nowhere and tore the connection down (#156)
//   N7  4120: a room whose join is still on its way pauses; a joined one not
//   N8  4120: the try in p2p-manager asks the room, not only the line
//
// Runs as:  npx tsx tests/renegotiate-pause-note.smoke.mjs

import { renegotiateLateNote, renegotiatePauseNote, renegotiateRoomPauseNote } from "../src/app/lib/renegotiate-ladder.ts";
import { readFileSync } from "node:fs";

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

ok(/refused \(proof_required\)/.test(renegotiateRoomPauseNote({ roomJoined: false, rejection: "proof_required" }) ?? ""), "N6 a refused room pauses with its refusal");
ok(/not joined yet/.test(renegotiateRoomPauseNote({ roomJoined: false, rejection: undefined }) ?? "")
  && renegotiateRoomPauseNote({ roomJoined: true, rejection: undefined }) === null, "N7 a join on its way pauses, a joined room does not");
const mgr = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
ok(/\?\? renegotiateRoomPauseNote\(\{ roomJoined: this\.mux\.isRoomJoined\(c\.roomId\)/.test(mgr), "N8 the try asks whether its room is joined");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
