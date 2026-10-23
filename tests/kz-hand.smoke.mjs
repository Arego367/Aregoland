// Smoke 3643 — the hand's command line and its three hands agree.
//
// devices/hand/kz-hand turns `kz-hand <device> <command> …` into one JSON
// command (on KZ through bin/kz-hand, on the Mac itself) and shows the answer.
// The hands that run it cannot run here: the iPhone and Mac hand is an
// XCUITest (native/ios/AregolandHand/HandTests.swift), the Galaxy hand a
// PowerShell script over adb on the laptop (devices/hand/kz-hand.ps1). What
// is held here: the words become the right command and wrong words are
// refused with exit 2; every command the line can send is one both hands
// know; the answer is shown with its picture written out; the Galaxy hand
// refuses the volume and power keys (the devices stay silent) and never
// force-stops; the PowerShell stays ASCII (5.1 reads it as ANSI); and the
// normal Apple runs never run the hand (its own scheme).
//
// CROSS-CHECKED: with the `'swipe' {` branch taken out of the Galaxy hand,
// the command check goes red (tests/mutants/tests/kz-hand.smoke.mjs.patch).
//
// Run: node tests/kz-hand.smoke.mjs

import { readFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const tool = new URL("devices/hand/kz-hand", root).pathname;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const hand = (args, input) => spawnSync("python3", ["-I", tool, ...args], { encoding: "utf8", input });
const json = (...args) => {
  const r = hand(["--json", ...args]);
  return r.status === 0 ? JSON.parse(r.stdout) : { refused: r.status, why: r.stderr };
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── the words → the command ─────────────────────────────────────────────
const cases = [
  [["iphone", "screen"], { device: "iphone", cmd: "screen", shot: true }],
  [["galaxy", "screen", "--no-shot"], { device: "galaxy", cmd: "screen", shot: false }],
  [["iphone", "tap", "Weiter"], { device: "iphone", cmd: "tap", label: "Weiter" }],
  [["iphone", "tap", "Weiter|Continue", "--app", "aregoland"], { device: "iphone", cmd: "tap", app: "eu.aregoland.app", label: "Weiter|Continue" }],
  [["galaxy", "tap", "540", "1200"], { device: "galaxy", cmd: "tap", x: 540, y: 1200 }],
  [["iphone", "tap", "~Einladung", "--nth", "1", "--app", "system"], { device: "iphone", cmd: "tap", app: "com.apple.springboard", nth: 1, label: "~Einladung" }],
  [["mac", "hold", "Safari", "--secs", "2"], { device: "mac", cmd: "hold", secs: 2, label: "Safari" }],
  [["iphone", "swipe", "up", "~Kalender", "--app", "system"], { device: "iphone", cmd: "swipe", app: "com.apple.springboard", dir: "up", label: "~Kalender" }],
  [["emu1", "swipe", "10", "20", "30", "40"], { device: "emu1", cmd: "swipe", from: [10, 20], to: [30, 40] }],
  [["galaxy", "type", "hallo welt", "--into", "Nachricht"], { device: "galaxy", cmd: "type", text: "hallo welt", into: "Nachricht" }],
  [["iphone", "key", "home"], { device: "iphone", cmd: "key", key: "home" }],
  [["mac", "key", "q", "--mod", "cmd"], { device: "mac", cmd: "key", key: "q", mods: ["cmd"] }],
  [["emu2", "key", "66"], { device: "emu2", cmd: "key", key: "66" }],
  [["iphone", "launch", "settings"], { device: "iphone", cmd: "launch", app: "com.apple.Preferences", fresh: false }],
  [["mac", "launch", "settings"], { device: "mac", cmd: "launch", app: "com.apple.systempreferences", fresh: false }],
  [["iphone", "launch", "aregoland", "--fresh", "-KZProbe"], { device: "iphone", cmd: "launch", app: "eu.aregoland.app", fresh: true, args: ["-KZProbe"] }],
  [["galaxy", "close", "aregoland-kotlin"], { device: "galaxy", cmd: "close", app: "eu.aregoland.app.kotlin" }],
  [["iphone", "alert"], { device: "iphone", cmd: "alert" }],
  [["iphone", "alert", "Erlauben"], { device: "iphone", cmd: "alert", button: "Erlauben" }],
  [["galaxy", "wait", "Testlauf", "--secs", "30", "--gone"], { device: "galaxy", cmd: "wait", secs: 30, label: "Testlauf", gone: true }],
  [["iphone", "ping"], { device: "iphone", cmd: "ping" }],
  [["mac", "restart"], { device: "mac", cmd: "restart" }],
];
for (const [args, want] of cases) {
  const got = json(...args);
  ok(same(got, want), `kz-hand ${args.join(" ")} → ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

const refused = [
  ["laptop", "screen"],            // not a hand
  ["iphone"],                      // no command
  ["iphone", "poke", "x"],         // unknown command
  ["iphone", "tap"],               // neither label nor point
  ["iphone", "tap", "1", "2", "3"],
  ["iphone", "key", "back"],       // no back key on the iPhone
  ["galaxy", "key", "a", "--mod", "cmd"], // modifiers only on the Mac
  ["mac", "key", "q", "--mod", "hyper"],
  ["iphone", "swipe", "sideways"],
  ["iphone", "launch"],
  ["iphone", "launch", "eu.aregoland;rm"], // an app is a bundle id, nothing else
  ["iphone", "screen", "--into", "x"],      // an option the command does not take
  ["iphone", "wait", "x", "--secs", "500"],
  ["galaxy", "restart"],           // the Galaxy hand is no server
  ["galaxy", "tap", "x", "--app"], // an option without its value
];
for (const args of refused) {
  const got = json(...args);
  ok(got.refused === 2 && got.why.startsWith("kz-hand: "), `kz-hand ${args.join(" ")} is refused with exit 2 (got ${JSON.stringify(got)})`);
}

// ── every command the line sends is one both hands know ─────────────────
const commands = new Set(cases.map(([, c]) => c.cmd).concat(["stop", "log"]));
const swift = read("native/ios/AregolandHand/HandTests.swift");
const swiftKnows = new Set([...swift.matchAll(/case "([a-z]+)"(?:, "([a-z]+)")?:/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean));
const ps1 = read("devices/hand/kz-hand.ps1");
const ps1Knows = new Set([...ps1.matchAll(/^\t'([a-z]+)' \{/gm)].map((m) => m[1]));
for (const c of commands) {
  // log and restart the Mac answers itself (kz-hand), not the XCUITest
  if (!["log", "restart"].includes(c)) ok(swiftKnows.has(c), `the iPhone/Mac hand knows '${c}'`);
  if (!["stop", "restart"].includes(c)) ok(ps1Knows.has(c), `the Galaxy hand knows '${c}'`);
}

// ── the answer, as a person reads it ────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "kz-hand-smoke-"));
const answer = {
  ok: true, cmd: "screen", device: "iphone", app: "eu.aregoland.app", unit: "pt", size: [375, 667],
  elements: [{ type: "text", label: "Angehalten", frame: [16, 100, 200, 20] }, { type: "button", label: "Weiter", frame: [16, 500, 343, 44] }],
  system: [{ type: "other", label: "Kalender, Einladung", frame: [8, 8, 359, 80] }],
  alerts: [{ title: "Mitteilungen", texts: [], buttons: ["Erlauben", "Nicht erlauben"] }],
  png: Buffer.from("not really a png").toString("base64"),
};
const shown = hand(["--show", dir], JSON.stringify(answer));
ok(shown.status === 0, `a good answer exits 0 (${shown.status} ${shown.stderr})`);
ok(/button\s+"Weiter" \[16,500 343x44\]/.test(shown.stdout), `the element line names type, label and frame:\n${shown.stdout}`);
ok(/over the app \(system\):\n\s+other\s+"Kalender, Einladung"/.test(shown.stdout), "SpringBoard's banner is listed apart");
ok(/alert: Mitteilungen — buttons: \[Erlauben\] \[Nicht erlauben\]/.test(shown.stdout), "the alert and its buttons are listed");
const pics = readdirSync(dir).filter((f) => /^iphone-\d{8}-\d{6}\.png$/.test(f));
ok(pics.length === 1 && readFileSync(join(dir, pics[0]), "utf8") === "not really a png", `the picture is written out (${pics})`);
const no = hand(["--show", dir], JSON.stringify({ ok: false, cmd: "tap", device: "galaxy", error: "no element 'Weiter'" }));
ok(no.status === 1 && no.stdout.startsWith("galaxy: NO — no element 'Weiter'"), `a refusal exits 1 and says why (${no.stdout})`);
ok(hand(["--show", dir], "kz-device: no hand laid").status === 2, "no JSON from the door exits 2");
ok(hand(["--b64", "bm9wZQ=="]).status === 2, "the door word takes only a command --json made");
rmSync(dir, { recursive: true, force: true });

// ── what the Galaxy hand must never do ──────────────────────────────────
ok(!/[^\x00-\x7F]/.test(ps1), "the Galaxy hand is ASCII only");
ok(!/force-stop\b(?!\))/.test(ps1.replace(/never force-stop/g, "")), "the Galaxy hand never force-stops");
ok(/@\(24, 25, 26, 164\) -contains \$code/.test(ps1), "the volume and power keys are refused");
ok(!/\b(24|25|164)\b/.test(JSON.stringify(read("devices/hand/kz-hand").match(/"android": \([^)]*\)/)?.[0] ?? "")), "the line offers no volume key");

// ── the normal Apple runs never run the hand ────────────────────────────
const yml = read("native/ios/project.yml");
const auScheme = yml.slice(yml.indexOf("\n  Aregoland:\n    build:"));
ok(!auScheme.includes("AregolandHand"), "the Aregoland scheme (mac-build, ios-device) does not hold the hand");
ok(/AregolandHand:\n\s+# [^\n]*\n(?:\s+#[^\n]*\n)*\s+type: bundle\.ui-testing/.test(yml), "the hand is its own UI-test target");
ok(!/AregolandHand:[\s\S]*?dependencies:[\s\S]*?schemes:/.test(yml.slice(yml.indexOf("  AregolandHand:"), yml.indexOf("schemes:") + 8)), "the hand has no target app (starting it never reinstalls the test-world app)");
ok(read("devices/mac-build.sh").includes('kz-hand" mac stop'), "mac-build ends the Mac hand before its own UI tests");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
