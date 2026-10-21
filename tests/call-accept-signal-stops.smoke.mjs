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

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
