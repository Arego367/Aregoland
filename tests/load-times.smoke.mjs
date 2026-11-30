// Real load times on the device (load-times.ts, card 0 App Module 0.136, 4433g).
//
// Holds: the start line names paint, vault, core and usable in ms since the
// page's own start, a point never reached reads „–", and it is written once
// per page; opening a screen writes `screen <name>` with the time since it was
// asked — the start's own first screen (no ask) writes nothing, a second
// standing without a new ask writes nothing, and an ask older than the window
// is not a screen opening. Only numbers and the screen's name stand in a line.
//
// Lauf:  npx tsx tests/load-times.smoke.mjs

import {
  markBoot,
  bootLine,
  finishBoot,
  noteScreenAsked,
  noteScreenRender,
  noteScreenStanding,
  resetLoadTimesForTest,
  noteStartVisibility,
  noteVisible,
  bootTimes,
  SCREEN_ASK_WINDOW_MS,
} from "../src/app/lib/load-times.ts";

let failed = 0;
const ok = (cond, label, detail = "") => {
  if (!cond) { failed++; console.error(`✗ ${label}${detail ? `\n  ${detail}` : ""}`); }
  else console.log(`✓ ${label}`);
};

// 1 — the start line.
resetLoadTimesForTest();
markBoot("vault", 412.4);
markBoot("vault", 900); // the first mark of a point counts
markBoot("core", 655.6);
const lines = [];
const write = (ev, detail) => lines.push([ev, detail]);
finishBoot(write, 1203.2);
ok(lines.length === 1 && lines[0][0] === "start", "1a the start writes one line „start“", JSON.stringify(lines));
ok(/vault=412 core=656 usable=1203 ms$/.test(lines[0][1]), "1b vault, core, usable in rounded ms", lines[0][1]);
ok(/^paint=(–|\d+) /.test(lines[0][1]), "1c paint stands first (or „–“ where the browser does not say)", lines[0][1]);
finishBoot(write, 5000);
ok(lines.length === 1, "1d a second finish writes nothing — one start per page");

resetLoadTimesForTest();
ok(bootLine().includes("vault=– core=– usable=–"), "1e points never reached read „–“", bootLine());

// 1f — a start that began hidden (5315, diagnose #308: a push wake-up on a
// locked phone): `start hidden`, led by when it was first seen, every point
// counted from that moment; a point reached while still hidden reads 0.
resetLoadTimesForTest();
noteStartVisibility(true);
markBoot("vault", 300);
markBoot("core", 900);
noteVisible(2_440_000);
noteVisible(2_500_000); // the first visible moment counts
const hiddenLines = [];
finishBoot((ev, detail) => hiddenLines.push([ev, detail]), 2_441_877);
ok(hiddenLines.length === 1 && hiddenLines[0][0] === "start hidden", "1f a hidden start writes „start hidden“", JSON.stringify(hiddenLines));
ok(/^visible=2440000 paint=(–|\d+) vault=0 core=0 usable=1877 ms$/.test(hiddenLines[0][1]), "1g counted from the first visible moment (usable 1877, not 2441877)", hiddenLines[0][1]);
ok(bootTimes().usable === 1877 && bootTimes().vault === 0, "1h the scenario's figures count from it too", JSON.stringify(bootTimes()));
resetLoadTimesForTest();
noteStartVisibility(true);
ok(bootLine() === "visible=– paint=– vault=– core=– usable=– ms" || /^visible=– paint=\d+ /.test(bootLine()), "1i not seen yet reads visible=–", bootLine());
resetLoadTimesForTest();
noteVisible(500);
finishBoot((ev) => ok(ev === "start", "1j a page that began visible stays „start“"), 600);

// 2 — opening a screen.
resetLoadTimesForTest();
const screenLines = [];
finishBoot((ev, detail) => screenLines.push([ev, detail]), 100);
screenLines.length = 0;
ok(noteScreenStanding("dashboard", 150) === null && screenLines.length === 0, "2a the first screen without an ask writes nothing");
noteScreenAsked(2000);
const took = noteScreenStanding("kreis", 2347.6);
ok(Math.round(took) === 348 && screenLines.length === 1, "2b asked at 2000, standing at 2347.6 → 348 ms", JSON.stringify(screenLines));
ok(screenLines[0][0] === "screen kreis" && screenLines[0][1] === "348 ms", "2c the line is „screen kreis“ · „348 ms“", JSON.stringify(screenLines[0]));
ok(noteScreenStanding("kreis", 2400) === null && screenLines.length === 1, "2d standing again without a new ask writes nothing");
noteScreenAsked(10_000);
ok(noteScreenStanding("spaces", 10_000 + SCREEN_ASK_WINDOW_MS + 1) === null && screenLines.length === 1, "2e an ask older than the window is no screen opening");
noteScreenAsked(20_000);
noteScreenAsked(20_500); // the last ask counts (tap, then a redirect)
noteScreenStanding("menschen", 20_620);
ok(screenLines[1]?.[1] === "120 ms", "2f the latest ask counts", JSON.stringify(screenLines[1]));

// 2g — the render hook point: the first screen is no ask, a re-render of the
// same screen asks nothing, a render with another screen is the ask.
resetLoadTimesForTest();
const renderLines = [];
finishBoot((ev, detail) => renderLines.push([ev, detail]), 50);
renderLines.length = 0;
noteScreenRender("dashboard", 60);
noteScreenRender("dashboard", 70);
ok(noteScreenStanding("dashboard", 80) === null, "2g the start's first screen is no ask");
noteScreenRender("chatConversation", 3000);
noteScreenRender("chatConversation", 3010); // StrictMode's second render
noteScreenStanding("chatConversation", 3240);
ok(renderLines.length === 1 && renderLines[0][0] === "screen chatConversation" && renderLines[0][1] === "240 ms", "2h another screen's first render is the ask (240 ms)", JSON.stringify(renderLines));

// 3 — nothing but numbers and names.
ok(screenLines.every(([ev, d]) => /^screen [a-zA-Z]+$/.test(ev) && /^\d+ ms$/.test(d)), "3 a screen line carries only its name and a number");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nload-times: all green");
