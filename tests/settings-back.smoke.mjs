// Task 6050g — „Zurück" from a settings page goes exactly one step back.
//
// A page opened from the settings list goes back to the list; a page entered
// DIRECTLY (a module gear, a notice, a toast) leaves Settings to the screen
// before — the person never saw the list. That used to hang on three flags
// (Menschen gear, module gears, Entdecken gear); the notices' pages (security,
// notifications, storage, backup, moments) had none and landed on the list.
// Now one flag, `enteredDirect`, and one back, `pageBack`. This guard keeps it
// that way:
//   • every page in SettingsScreen.tsx takes `onBack={pageBack}` — no page
//     decides its own back again;
//   • every deep link marks the page as entered directly;
//   • every list row opens its page through openSubmenu / openModuleSettings,
//     which clear the mark.
//
// Läuft als:  node tests/settings-back.smoke.mjs

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(resolve(ROOT, "src/app/components/SettingsScreen.tsx"), "utf8");
let failed = 0;
const ok = (cond, label) => { if (cond) console.log(`ok   ${label}`); else { failed++; console.error(`FAIL ${label}`); } };

const pages = [...src.matchAll(/page = <(\w+)([^\n]*)/g)];
ok(pages.length >= 14, `all settings pages found (${pages.length})`);
for (const [, name, rest] of pages) ok(/onBack=\{pageBack\}/.test(rest), `${name} goes back through pageBack`);
ok(/const pageBack = enteredDirect \? onBack : goMain;/.test(src), "pageBack: entered directly → leave Settings, else → the list");

const effect = src.slice(src.indexOf("consumedDeepLinkRef.current = notificationDeepLink.nonce"), src.indexOf("onNotificationDeepLinkConsumed?.();"));
ok(effect.length > 0 && /setEnteredDirect\(true\)/.test(effect), "every deep link marks the page as entered directly");

ok(!/onClick=\{\(\) => setActiveSubmenu\(/.test(src), "no list row opens a page around openSubmenu (which clears the mark)");
for (const fn of ["goMain", "openModuleSettings", "openSubmenu"]) {
  const line = src.split("\n").find((l) => l.includes(`const ${fn} = `)) ?? "";
  ok(/setEnteredDirect\(false\)/.test(line), `${fn} clears the mark`);
}

// 6050s: Settings unmounts when left (to Hilfe, Profil, a Wolke page); the
// open page is reported to App for the trail and opened again on back.
ok(/onOpenPageChange\?\.\(activeSubmenu === "main" \? null : \{ submenu: activeSubmenu, moduleId: moduleSubmenuId, direct: enteredDirect \}\)/.test(src), "6050s: the open page is reported for the trail");
ok(/setActiveSubmenu\(reopenPage\.submenu as SettingsSubmenu\);\s*setEnteredDirect\(reopenPage\.direct\);/.test(src), "6050s: back onto Settings opens the page again with its own back");
const app = readFileSync(resolve(ROOT, "src/app/App.tsx"), "utf8");
ok(/else if \(left === "settings"\) trail = trailWithSpot\(trail, left, \{ settings: settingsOpenRef\.current \}\);/.test(app), "6050s: leaving Settings notes the page on the trail");
ok(/if \(stop\.screen === "settings" && stop\.spot\?\.settings\) setSettingsReopen\(/.test(app), "6050s: back onto Settings hands the page back");
ok(/reopenPage=\{settingsReopen\}/.test(app), "6050s: App passes the page to SettingsScreen");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("settings-back: all ok");
