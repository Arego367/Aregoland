// 3522bs — the server sender's role in the test world, the app half.
//
// B of the P98/P99 device checks is a headless browser on the CC server
// (scripts/devices/server-sender.mjs) in the hidden role `skript-sender`, the
// last partner of kind only (signaling-server/testgeraete.js, its own smoke
// checks the server half). It is online only while the script runs, so:
//   1. app and server name the same script roles;
//   2. such a page runs the contacts scenario only (no call or picture
//      scenario lands on kind in the middle of a device check);
//   3. kind's `connection.pair-rooms` does not wait for its line, and
//      `partnerContact` (the scenarios' one partner) never picks it;
//   4. the setup drive takes the hidden role on the server — it is not in
//      the role pick.
//
// Counter-check (tests/mutants/tests/testmode-script-role.smoke.mjs.patch):
// the script-role filter in connection.pair-rooms removed → 3 goes red.
//
// Runs as:  npx tsx tests/testmode-script-role.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

const { isScriptRole, SCRIPT_SENDER_ROLE, SCRIPT_CHILD_ROLE, SCRIPT_ROLE_SCENARIOS } = await import("../src/app/lib/testmode/script-roles.ts");
const server = read("signaling-server/testgeraete.js");

// 1
const serverRoles = [...server.matchAll(/\{ role: '([a-z0-9-]+)', partnerOf: '([a-z0-9-]+)' \}/g)].map((m) => m[1]);
ok(`app and server name the same script roles (${serverRoles.join(", ")})`, JSON.stringify(serverRoles) === JSON.stringify([SCRIPT_SENDER_ROLE, SCRIPT_CHILD_ROLE]));
ok("a script role is told apart from the device roles", isScriptRole("skript-sender") && isScriptRole("skript-kind") && !isScriptRole("kind") && !isScriptRole(null));

// 2
const run = read("src/app/lib/testmode/test-run.ts");
ok("its page runs the contacts scenario only", JSON.stringify(SCRIPT_ROLE_SCENARIOS) === '["connection.contacts"]'
  && /isScriptRole\(role\) \? SCENARIO_CATALOG\.filter\(\(s\) => SCRIPT_ROLE_SCENARIOS\.includes\(s\.id\)\) : SCENARIO_CATALOG/.test(run)
  && /runnableScenarios\(catalog, caps/.test(run) && /round\(caps, startWith, role\)/.test(run));

// 3
const catalog = read("src/app/lib/testmode/catalog.ts");
ok("kind's pair-rooms check leaves the script role out",
  /\(await partners\(\)\)\.filter\(\(p\) => isContact\(p\.deviceId\) && !isScriptRole\(p\.role\)\)/.test(catalog));
const peer = read("src/app/lib/testmode/peer.ts");
ok("partnerContact never picks it", /find\(\(x\) => isContact\(x\.deviceId\) && !isScriptRole\(x\.role\)\)/.test(peer));

// 4
const drive = read("src/app/lib/testmode/setup-drive.ts");
ok("the setup drive takes the hidden role on the server",
  /if \(isScriptRole\(wanted\)\) \{[\s\S]*?takeRoleOnServer\(wanted, 'CC-Server \(Skript\)'\)[\s\S]*?rememberRole\(wanted\)/.test(drive));
ok("the role has its name for the Testlauf screen", JSON.parse(read("src/i18n/locales/de.json")).testmode.role.names["skript-sender"] === "Skript-Sender (Server)"
  && JSON.parse(read("src/i18n/locales/de.json")).testmode.role.names["skript-kind"] === "Skript-Kind (Server)");

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
