// Smoke 3495s — the device step runner and its step files agree.
//
// devices/adb-steps.ps1 runs plain-text step files on the laptop's Android
// devices (it cannot run here: PowerShell and adb live on the laptop). What
// can be held here: every step a file uses is one the runner knows, every
// {value} a file needs is named in its head, `close` never force-stops (a
// stopped app gets no FCM — the whole check would be void), and the runner
// stays ASCII (Windows PowerShell 5.1 reads a .ps1 without BOM as ANSI).
//
// CROSS-CHECKED: with the `'reach' {` branch taken out of the runner, the
// step-file check goes red.
//
// Run: node tests/adb-steps.smoke.mjs

import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const runner = read("devices/adb-steps.ps1");
const known = new Set();
for (const m of runner.matchAll(/^\t\t'([a-z~?!-]+)' \{/gm)) known.add(m[1]);
for (const m of runner.matchAll(/\$_ -eq '([a-z~?!-]+)'/g)) known.add(m[1]);
ok(known.size >= 20, `the runner's steps are read (${[...known].join(", ")})`);

const files = readdirSync(new URL("devices/steps/", root)).filter((f) => f.endsWith(".txt"));
ok(files.length >= 8, `step files found: ${files.length}`);
for (const f of files) {
  const lines = read(`devices/steps/${f}`).split(/\r?\n/);
  const head = lines.filter((l) => l.trim().startsWith("#")).join("\n");
  // A value read off a screen (`read <pattern> into <name>`) needs no head entry.
  const readInto = new Set(lines.flatMap((l) => { const m = /^read .+\s+into\s+([a-z0-9]+)$/i.exec(l.trim()); return m ? [m[1]] : []; }));
  for (const [i, raw] of lines.entries()) {
    const l = raw.trim();
    if (!l || l.startsWith("#")) continue;
    const cmd = l.split(" ")[0];
    ok(known.has(cmd), `${f}:${i + 1} step '${cmd}' is known to the runner`);
    for (const v of l.matchAll(/\{([a-z][a-z0-9]*)\}/gi)) {
      if (v[1] === "n" || readInto.has(v[1])) continue;
      ok(new RegExp(`\\b${v[1]}=`).test(head), `${f}:${i + 1} {${v[1]}} is named in the file's head`);
    }
  }
}

const close = runner.slice(runner.indexOf("'close' {"), runner.indexOf("'lock' {"));
ok(/am kill \$script:pkg/.test(close) && !/force-stop/.test(close), "close kills like a swipe, never force-stop");
ok(!/[^\x00-\x7F]/.test(runner), "the runner is ASCII");
// 5281: One UI folds the app's notices under another notice of the app (the
// fetch notice) - open-notice finds the group's line among ALL the app's
// notices and taps its count once before it swipes the line.
const openNotice = runner.slice(runner.indexOf("'open-notice' {"), runner.indexOf("# Several notices of the app stand as one stack"));
ok(/foreach \(\$cand in @\(Shade \|/.test(openNotice), "open-notice looks for the group's line among all the app's notices");
ok(/\$count\.Count -gt 0 -and -not \$countTapped/.test(openNotice) && /input swipe \$gline/.test(openNotice), "open-notice taps the group's count once, else swipes the line");

console.log(`adb-steps.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
