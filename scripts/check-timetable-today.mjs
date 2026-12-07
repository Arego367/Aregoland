// Build check 6049 — the group timetable shows TODAY all day long.
//
// 5182 let the area jump to the next school day once today's last lesson had
// ended (live, with the minute of „Jetzt"). Aras (6049a): a parent glancing at
// when the child comes home then saw tomorrow — wrong. Today stays today; only
// the user's own tap (‹ ›, swipe, date) shows another day. The weekend still
// opens on the coming Monday (there is no school day today).
//
// Checked:
//  1. `defaultTimetableDay` in group-timetable.ts takes the day alone — no
//     clock, no plan, no lessons — and never steps on with `nextSchoolDay`.
//  2. In GroupTimetableSection.tsx the default day (`standardTag`) and the
//     shown day (`gezeigt`) are computed without the clock (`minuteJetzt`,
//     `nowMinutes`, `Date`).
//  3. The sentence „Heute ist Schluss – hier steht schon …"
//     (`kreis.timetableDoneToday`) is not back in any language.
//
// CROSS-CHECKED: the 5182 body of defaultTimetableDay put back, or
// `minuteJetzt` handed into the standardTag line, turns this red.
//
// Run: node scripts/check-timetable-today.mjs

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const bad = [];

const lib = readFileSync(join(repo, "src/app/lib/group-timetable.ts"), "utf8");
const fn = lib.match(/export function defaultTimetableDay\(([^)]*)\)[^{]*\{([\s\S]*?)\n\}/);
if (!fn) bad.push("group-timetable.ts: defaultTimetableDay not found");
else {
  if (fn[1].trim() !== "today: string") bad.push(`group-timetable.ts: defaultTimetableDay takes (${fn[1].trim()}) — only the day may decide, not the clock or the lessons`);
  if (/nextSchoolDay|nowMinutes|lessonsForDay|Date\b/.test(fn[2])) bad.push("group-timetable.ts: defaultTimetableDay steps on by time or lessons");
}

const ui = readFileSync(join(repo, "src/app/components/GroupTimetableSection.tsx"), "utf8");
for (const name of ["standardTag", "gezeigt"]) {
  const line = ui.match(new RegExp(`const ${name}\\s*=([^;]*);`));
  if (!line) bad.push(`GroupTimetableSection.tsx: const ${name} not found`);
  else if (/minuteJetzt|nowMinutes|jetzt|Date\b/i.test(line[1])) bad.push(`GroupTimetableSection.tsx: ${name} reads the clock: ${line[1].trim()}`);
}

const dir = join(repo, "src/i18n/locales");
for (const f of readdirSync(dir)) if (f.endsWith(".json") && readFileSync(join(dir, f), "utf8").includes('"timetableDoneToday"')) bad.push(`${f}: kreis.timetableDoneToday is back`);

if (bad.length) {
  console.error("✗ check-timetable-today: the timetable must show today all day (6049):");
  for (const b of bad) console.error("  " + b);
  process.exit(1);
}
console.log("check-timetable-today: ok");
