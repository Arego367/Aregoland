// 4185 — a WebRTC build that never opens its channel hands over to the ladder
// (renegotiate-ladder.ts `buildHangNote`, p2p-manager.ts `armBuildHangWatch`).
//
// THE FINDING (test devices, 31.10.): connection.pair-rooms red on kind and
// kind2 against elternteil (iPhone, fresh after a page restart). kind answered
// the offer and waited 129 s with `pc new/new/complete/stable`, no ICE pair,
// ladder 0; kind2 sat 77 min in „Answer angenommen" the same way. A pc that
// never meets a remote candidate stays 'new' — 'failed' never fires, and only
// a send attempt ever started the ladder.
//
// HOLDS:
//   H1  an open channel is no hang
//   H2  a channel that never came (or still connects) is a hang, with where it stood
//   H3  the watch looks only once the build is no longer fresh
//   H4  every finished build arms the watch, and the watch starts the ladder
//   H5  the freshness rule reads the same constant
//   H6  4691c (#220): a build torn down meanwhile (no pc) is no hang
//
// Runs as:  npx tsx tests/build-hang-watch.smoke.mjs

import { buildHangNote, renegotiateNumbers } from "../src/app/lib/renegotiate-ladder.ts";
import { readFileSync } from "node:fs";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

ok(buildHangNote({ channelState: "open", pcState: "connected", step: "Answer gesendet" }) === null, "H1 an open channel is no hang");
const none = buildHangNote({ channelState: undefined, pcState: "new", step: "Answer gesendet" });
const connecting = buildHangNote({ channelState: "connecting", pcState: "new", step: "Answer angenommen" });
ok(/pc new/.test(none ?? "") && /channel none/.test(none ?? "") && /Answer gesendet/.test(none ?? ""), `H2 no channel is a hang (${none})`);
ok(/channel connecting/.test(connecting ?? ""), `H2 a channel still connecting is a hang (${connecting})`);
ok(renegotiateNumbers().buildHangMs > renegotiateNumbers().buildFreshMs, "H3 the watch looks after the build stopped being fresh");

const mgr = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
const start = mgr.indexOf("private async startWebRTC(");
const end = mgr.indexOf("private armBuildHangWatch(", start);
const body = start >= 0 && end > start ? mgr.slice(start, end) : "";
ok(/this\.armBuildHangWatch\(c, gen\);\s*\}\s*(\/\*\*[\s\S]*?\*\/\s*)?$/.test(body), "H4 startWebRTC arms the watch at its end");
const watch = mgr.slice(end, mgr.indexOf("\n  }\n", end));
ok(/buildHangNote\(/.test(watch) && /this\.scheduleRenegotiate\(c\)/.test(watch) && /renegotiateNumbers\(\)\.buildHangMs/.test(watch), "H4 the watch starts the ladder after the hang time");
ok(/if \(!c\.pc\) return;[\s\S]*buildHangNote\(/.test(watch), "H6 a torn-down build (no pc) is not called hung");
// 5984aw: the freshness rule is the core's (`buildFresh`, its window is buildFreshMs); the manager hands the age in.
ok(/buildFreshOf\(\{\s*ageMs: c\.handshakeAt !== undefined \? performance\.now\(\) - c\.handshakeAt : undefined/.test(mgr), "H5 freshness hands the build's age to the core's buildFresh");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
