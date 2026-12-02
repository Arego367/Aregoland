// 3964h — the server child (scripts/devices/server-child.mjs), Prüf-K of card
// 2 P152: a hidden script role, the partner of elternteil only (CEO 3824ag d).
//   1. app and server name skript-kind as a script role, partner of elternteil;
//      the setup drive picks no level for it and reloads past the level step,
//      so it keeps the start 0 (5685: 0 is no own choice; 5735: from 12
//      no guardian lowers it, 3964i) under its own name;
//   2. the script's commands and options: setup | status | link <AG1k:…> |
//      hold [--stay] | shot <name> [--fragen] | ask <text> (3964j), the profile ~/skript-kind-profile by
//      default; a link without a child code, a shot name with a path in it and
//      a stay out of range are refused before any browser starts;
//   3. the script runs in that role, and `shot` beside a running `hold` asks
//      the hold page instead of opening the profile a second time; setup
//      waits for no contact (5735: at 0 the child asks nobody — the link
//      comes first, `link <code>` from family.child-setup's red).
//
// Counter-check (tests/mutants/tests/server-child.smoke.mjs.patch): the link
// code check removed → 2 goes red.
//
// Runs as:  npx tsx tests/server-child.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// 1
const { isScriptRole, SCRIPT_CHILD_ROLE } = await import("../src/app/lib/testmode/script-roles.ts");
const { roleLevel, roleName } = await import("../src/app/lib/testmode/setup-drive.ts");
const { TEST_SCRIPT_ROLES } = await import("../signaling-server/testgeraete.js");
ok("the app names skript-kind a script role", SCRIPT_CHILD_ROLE === "skript-kind" && isScriptRole("skript-kind"));
ok("the server: hidden script role, partner of elternteil only",
  TEST_SCRIPT_ROLES.some((r) => r.role === "skript-kind" && r.partnerOf === "elternteil"));
ok("the setup drive picks no level for it (start 0), under its own name", roleLevel("skript-kind") === null && roleName("skript-kind") === "Skript-Kind (Server)"
  && roleLevel("skript-sender") === "Ab 18 — Erwachsen" && roleLevel("kind2") === "Ab 12");

// 2
const { parseChildArgs, CHILD_ROLE, STAY_MAX } = await import("../scripts/devices/server-child-args.mjs");
const p = (s) => parseChildArgs(s.split(" ").filter(Boolean), "/home/t");
const setup = p("setup");
ok("setup: the role's own profile, dev, its shots folder", CHILD_ROLE === "skript-kind" && setup.cmd === "setup"
  && setup.profile === "/home/t/skript-kind-profile" && setup.base === "https://dev.aregoland.eu" && setup.shots === "server-child-shots");
ok("status runs", p("status").cmd === "status");
ok("unknown or no command: the usage", !!p("send x").error && !!p("").error);
ok("link takes elternteil's stamped child code", p("link AG1k:0a1b2c3d4e5f.Zx9_-k").code === "AG1k:0a1b2c3d4e5f.Zx9_-k");
ok("link without a child code is refused", !!p("link").error && !!p("link 0a1b2c3d4e5f").error && !!p("link AG1s:0a1b2c3d4e5f").error && !!p("link AG1k:x").error);
ok("hold stays 900 s, or --stay", p("hold").stay === 900 && p("hold --stay 1800").stay === 1800);
ok("a stay out of range is refused", !!p("hold --stay 0").error && !!p(`hold --stay ${STAY_MAX + 1}`).error && !!p("hold --stay 10m").error);
ok("shot takes a plain name", p("shot vor-aus").name === "vor-aus");
ok("a shot name with a path is refused", !!p("shot ../x").error && !!p("shot a/b").error && !!p("shot").error);
ok("shot --fragen opens the call's questions first", p("shot vor-aus --fragen").fragen === true && p("shot vor-aus").fragen === false);
ok("ask takes the question's text", p("ask Prüf-Frage-K").text === "Prüf-Frage-K");
ok("ask without a text, or one too long, is refused", !!p("ask").error && !!p("ask --stay").error && !!parseChildArgs(["ask", "x".repeat(501)], "/h").error);
ok("--profile, --base and --shots are taken", (() => {
  const r = p("status --profile /p --base https://x.test/ --shots /s");
  return r.profile === "/p" && r.base === "https://x.test" && r.shots === "/s";
})());

// 3
const script = read("scripts/devices/server-child.mjs");
ok("the script runs in that role, from the argument module", /import \{ CHILD_ROLE as ROLE, parseChildArgs \} from '\.\/server-child-args\.mjs';/.test(script)
  && /#testwelt=1&einrichten=\$\{ROLE\}/.test(script));
ok("a shot or ask beside a running hold asks the hold page", /if \(\(a\.cmd === 'shot' \|\| a\.cmd === 'ask' \|\| a\.cmd === 'status'\) && lockHolder\(\)\?\.what\?\.startsWith\('hold'\)\)/.test(script) && /existsSync\(SHOT_REQUEST\)/.test(script));
ok("3964aa: status beside a running hold asks the hold page, which answers it from the call", /a\.cmd === 'shot' \|\| a\.cmd === 'ask' \|\| a\.cmd === 'status'\) && lockHolder\(\)/.test(script) && /if \(req\.status\) return `ok/.test(script));
ok("3964t: hold prints the child's partner half from the page's list (no console — the build drops it), status its newest test texts",
  /seen = await printNotes\(page, seen\);/.test(script) && /window\.__aregolandHouseNotes/.test(script) && !/page\.on\('console'/.test(script)
  && /k\?\.startsWith\('aregoland_msg_'\)/.test(script));
const housePartner = read("src/app/lib/testmode/house-partner.ts");
ok("3964t: the child's house half writes its notes into that list, never the console", /__aregolandHouseNotes\?: typeof notes \}\)\.__aregolandHouseNotes = notes;/.test(housePartner) && !/console\./.test(housePartner));
const half = read("src/app/lib/testmode/partner-half.ts");
ok("3964q: a house join or call join that throws says so to the founder", (half.match(/brach ab \(\$\{err instanceof Error \? err\.message : String\(err\)\}\)/g) ?? []).length === 2
  && !/joinOnInvite\(peer, inv\.nonce, inv\.code\)\.catch\(\(\) => answered\.delete/.test(half));
ok("ask sends through the call's „Fragen“ sheet", /getByLabel\('Deine Frage'\)\.fill\(req\.ask\)/.test(script) && /getByRole\('button', \{ name: 'Frage senden' \}\)/.test(script));
ok("link goes through the child's code entry (the scan without a camera)", /getByRole\('button', \{ name: 'Kein QR\? Code eingeben' \}\)/.test(script)
  && /getByLabel\('Verknüpfungscode vom Elternteil'\)\.fill\(a\.code\)/.test(script));
ok("5735: setup waits for no contact, names the link as next, and stops a child at 12 or above",
  !/watchContactsVerdict/.test(script) && !/aria-label\^="Chat mit "/.test(script) && !/aregoland_contact_status/.test(script)
  && /`link <code>`, then family\.child-setup again under `hold`/.test(script) && /at >= 12\) \{\s*return fail\(page, `this child account stands at level/.test(script));
ok("5713s: an unanswered status/shot/ask takes its request back; a hold that cannot answer holds on",
  /\.answer === answer\) unlinkSync\(SHOT_REQUEST\)/.test(script) && /try \{ writeFileSync\(req\.answer, said\); \} catch/.test(script));

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
