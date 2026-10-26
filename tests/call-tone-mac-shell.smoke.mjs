// 3899 — the Apple shell on the Mac plays no WebAudio call tone.
//
// On the grandparents' Mac (26.10) the test app's page stood still 10 s at
// every call phase, 20 s per call: the ring tone's AudioContext waited on the
// audio server and failed, and the page's next audio-session call waited behind
// it. Nothing was ever heard. The tone now skips WebAudio in that shell.
//
// Mutant: tests/mutants/tests/call-tone-mac-shell.smoke.mjs.patch (the guard dropped).
// Run:  npx tsx tests/call-tone-mac-shell.smoke.mjs

import { readFileSync } from "node:fs";
import { isAppleDesktopShell } from "../src/app/lib/native/apple-desktop.ts";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const appleWin = { webkit: { messageHandlers: { aregolandIpc: { postMessage() {} } } } };
ok("Mac: the IPC handler without a phone shell", isAppleDesktopShell(appleWin, false) === true);
ok("iPhone: the same handler with a phone shell is not the Mac", isAppleDesktopShell(appleWin, true) === false);
ok("a browser (Safari too) has no IPC handler", isAppleDesktopShell({ webkit: { messageHandlers: {} } }, false) === false);
ok("a page without webkit", isAppleDesktopShell({}, false) === false);
ok("no window", isAppleDesktopShell(undefined, false) === false);

// The tone asks before it opens any AudioContext.
const src = readFileSync(new URL("../src/app/lib/call-tone.ts", import.meta.url), "utf8");
const start = src.slice(src.indexOf("  start(kind: CallToneKind)"));
const guard = start.indexOf("if (isAppleDesktopShell(window, isNativeShell())) return;");
const opens = start.indexOf("new Ctor()");
ok("CallTone.start returns in the Mac shell before it opens an AudioContext", guard > 0 && opens > 0 && guard < opens);
const native = start.indexOf("nativeStartRingtone()");
ok("the native ring tone of a phone shell is still asked first", native > 0 && native < guard);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall green");
