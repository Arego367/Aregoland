// Task 6050p — „Zurück" from a Hilfe page goes exactly one step back.
//
// Hilfe entered straight onto a page (a page's help link, the emergency
// alert, a support answer's toast) went back to the Hilfe menu the person
// never saw. Now every page's back runs through `pageBack`: entered directly
// → leave Hilfe (onBack); once the menu was shown → the menu. Pages opened
// from another Hilfe page go back to it („Neue Anfrage" from a chapter or a
// request, a request from the list). Source guard on HelpScreen.tsx.
//
// Läuft als:  node tests/help-back.smoke.mjs

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(resolve(ROOT, "src/app/components/HelpScreen.tsx"), "utf8");
let failed = 0;
const ok = (cond, label) => { if (cond) console.log(`ok   ${label}`); else { failed++; console.error(`FAIL ${label}`); } };

ok(/useState\(\(\) => active !== "main"\)/.test(src), "a Hilfe opened onto a page is marked as entered directly");
ok(/if \(active === "main"\) setEnteredDirect\(false\)/.test(src), "showing the menu clears the mark");
ok(/const pageBack = \(\) => \{ if \(enteredDirect\) onBack\(\); else goMain\(\); \};/.test(src), "pageBack: entered directly → leave Hilfe, else → the menu");
ok(!/onBack=\{goMain\}|onCancel=\{goMain\}/.test(src), "no page goes back to the menu on its own");
const tabs = [...src.matchAll(/<(\w+Tab)\b[^>]*?onBack=\{([^}]*\}?)/gs)].map((m) => m[1]);
ok(tabs.length >= 9, `the Hilfe pages carry a back (${tabs.length})`);
ok(/onBack=\{\(\) => \{ if \(thread\.from === "main"\) pageBack\(\); else setActive\(thread\.from\); \}\}/.test(src), "a request goes back to where it was opened from");
ok(/onBack=\{\(\) => \{ if \(requestFrom === "main"\) pageBack\(\); else setActive\(requestFrom\); \}\}/.test(src), 'Neue Anfrage goes back to where it was opened from');
ok(!/setActive\("newRequest"\)/.test(src.replace(/const openNewRequest[^\n]*/, "")), 'Neue Anfrage is opened only through openNewRequest');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("help-back: all ok");
