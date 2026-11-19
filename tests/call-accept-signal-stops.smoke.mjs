// 3491 — the callee's repeated callaccept push stops once the call stands or is gone.
//
// THE FINDING (diagnose #86, 20.10.): the caller got `callaccept` every 10 s
// for two minutes, also after the call had ended. `signalComing` (App.tsx)
// repeats the push while the native accept is pre-armed; a call taken inside
// the open chat — and a call the caller gave up — never cleared the pre-arm,
// so only the 2-min TTL ended it.
//
// A source guard like call-accept-window.smoke.mjs: the state lives in App.tsx
// between React effects and native events.
//
// HOLDS:
//   S1  „call screen stands" (connecting or active) clears the pre-arm of its room
//   S2  a cancelled call clears it
//   S3  both listeners are taken down with the effect
//   S4  anchor: signalComing still ends when the pre-arm is gone
//   S5  3536x (diagnose #219): the app remembers the room whose call screen
//       the chat reports standing, forgets it when the chat reports it gone,
//       and a late second accept for that room arms nothing — it returns
//       before the pre-arm is set
//   S6  5102c (diagnose #269, 17.11.): the same for an answered group ring —
//       the answered room is remembered, forgotten when the group call goes
//       idle, and a late second accept for it returns before arming
//
// Runs as:  npx tsx tests/call-accept-signal-stops.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const at = (marker, lines = 12) => {
  const i = app.indexOf(marker);
  return i < 0 ? "" : app.slice(i).split("\n").slice(0, lines).join("\n");
};

const onScreen = at("const onCallScreen = (e: Event) => {\n      const detail = (e as CustomEvent<{ roomId?: string; active?: boolean }>).detail;\n      if (detail?.active === true", 4);
ok("S1 call screen stands → pre-arm of its room cleared", onScreen.includes("nativeAcceptedRoomsRef.current.delete(detail.roomId)"));
const onCancel = at("const onCallCancelled = (e: Event) => {", 4);
ok("S2 a cancelled call clears it", onCancel.includes("nativeAcceptedRoomsRef.current.delete(room)"));
ok(
  "S3 both listeners are added and taken down",
  app.includes("window.addEventListener(CALL_SCREEN_VISIBLE_EVENT, onCallScreen);\n    window.addEventListener(CALL_CANCEL_EVENT, onCallCancelled);")
    && app.includes("window.removeEventListener(CALL_CANCEL_EVENT, onCallCancelled);"),
);
const coming = at("const signalComing = () => {", 5);
ok("S4 anchor: signalComing ends without a pre-arm", coming.includes("if (armedAt === undefined ||"));

const remember = at("const onCallScreen = (e: Event) => {", 6);
ok("S5 the standing call screen's room is remembered", remember.includes("chatCallRoomRef.current = detail.roomId;"));
ok("S5 … and forgotten when that screen goes", remember.includes("else if (detail?.roomId === chatCallRoomRef.current) chatCallRoomRef.current = null;"));
const accepted = at("const onAccepted = (e: Event) => {", 75);
const guard = accepted.indexOf("if (chatCallRoomRef.current === room) {");
const arm = accepted.indexOf("nativeAcceptedRoomsRef.current.set(room, Date.now());");
ok("S5 a late accept for the running call returns before arming", guard > 0 && arm > guard && /if \(chatCallRoomRef\.current === room\) \{\n[^\n]*\n\s*return;/.test(accepted));

const groupGuard = accepted.indexOf("if (groupCallAnsweredRoomRef.current === room) {");
ok("S6 a late accept for the answered group ring returns before arming", groupGuard > 0 && arm > groupGuard && /if \(groupCallAnsweredRoomRef\.current === room\) \{\n[^\n]*\n\s*return;/.test(accepted));
const answered = at("if (incomingCall.groupCall) {", 40);
ok("S6 … the answered group ring's room is remembered", answered.includes("groupCallAnsweredRoomRef.current = anruf.roomId;"));
const idle = at("if (st !== \"idle\") return;", 8);
ok("S6 … and forgotten when the group call goes idle", idle.includes("groupCallAnsweredRoomRef.current = null;"));

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
