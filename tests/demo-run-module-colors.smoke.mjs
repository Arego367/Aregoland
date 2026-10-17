// 3372m — two small libs the test-gap round 3369 found without a test.
//
// demo-run.ts (3193a): `isDemoRun()` is false until `installDemoIsolation`
// marks it, and the Google login refuses to leave the page once it is true —
// Google's redirect back to `/` would boot the real app in the demo tab.
//
// module-colors.ts (597f added the vault tile): every dashboard tile has a
// colour, each class is a full literal of the icon palette (the Tailwind
// scanner only generates literals), and theme.css defines the token behind it.
//
// Runs as:  npx tsx tests/demo-run-module-colors.smoke.mjs

import { readFileSync } from "node:fs";
import { code } from "./harness/source-reader.mjs";

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

// --- demo-run ---------------------------------------------------------------
globalThis.window = { location: { href: "about:blank" } };
const { isDemoRun, markDemoRun } = await import("../src/app/lib/demo-run.ts");
const { leaveForGoogleAuthorize } = await import("../src/app/lib/cloud-oauth-pkce.ts");

ok(isDemoRun() === false, "a fresh tab is not a demo run");
leaveForGoogleAuthorize("https://accounts.google.com/o/oauth2/v2/auth?x=1");
ok(window.location.href === "https://accounts.google.com/o/oauth2/v2/auth?x=1", "outside the demo the login leaves for Google");

window.location.href = "about:blank";
markDemoRun();
ok(isDemoRun() === true, "markDemoRun makes it a demo run");
let thrown = null;
try { leaveForGoogleAuthorize("https://accounts.google.com/o/oauth2/v2/auth?x=2"); } catch (e) { thrown = e; }
ok(thrown?.message === "demo_mode_no_oauth", "in the demo the login throws demo_mode_no_oauth");
ok(window.location.href === "about:blank", "in the demo the page does not leave");

const iso = code("src/demo/demo-isolation.ts");
const body = iso.slice(iso.indexOf("export async function installDemoIsolation"));
const fnEnd = body.indexOf("\n}");
const fn = body.slice(0, fnEnd);
ok(/\bmarkDemoRun\(\);\s*$/.test(fn.trimEnd()), "installDemoIsolation marks the run as its last statement");

// --- module-colors ----------------------------------------------------------
const { MODULE_COLORS, moduleColor } = await import("../src/app/lib/module-colors.ts");
const { DASHBOARD_TILE_DEFAULT_ORDER } = await import("../src/app/lib/dashboard-tiles.ts");
const theme = readFileSync(new URL("../src/styles/theme.css", import.meta.url), "utf8");

ok(DASHBOARD_TILE_DEFAULT_ORDER.includes("passwords"), "the vault tile is a dashboard tile");
for (const id of DASHBOARD_TILE_DEFAULT_ORDER) {
  const c = moduleColor(id);
  if (!c) { ok(false, `${id}: has a colour`); continue; }
  const tone = /^bg-icon-([a-z]+)-solid$/.exec(c.bg)?.[1];
  ok(!!tone, `${id}: bg is a full palette literal (${c.bg})`);
  ok(c.bgSoft === `bg-icon-${tone}-soft` && c.text === `text-icon-${tone}` && c.ring === `ring-icon-${tone}`,
    `${id}: bgSoft/text/ring use the same tone`);
  for (const t of [`--color-icon-${tone}:`, `--color-icon-${tone}-soft:`, `--color-icon-${tone}-solid:`]) {
    ok(theme.includes(t), `${id}: theme.css defines ${t.slice(0, -1)}`);
  }
}
ok(Object.keys(MODULE_COLORS).length === DASHBOARD_TILE_DEFAULT_ORDER.length, "no colour for a tile that does not exist");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\ndemo-run-module-colors: all checks green");
