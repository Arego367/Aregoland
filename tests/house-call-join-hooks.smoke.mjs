// Smoke test for 3888 — every caller of a house call's `join` hands the E2EE
// hooks.
//
// Since 3887 `SpaceCallManager.join` without them answers `no_e2ee` and the
// call never starts. The device scenario `house.call` still joined with
// `undefined` and went red on every device (3888). This reads every
// `.join(…)` on a SpaceCallManager in the app and asks that its fourth
// argument is not `undefined`.
//
// Run: `node tests/house-call-join-hooks.smoke.mjs`.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.tsx?$/.test(name)) yield p;
  }
}

// The arguments of a call starting at `open` (the index of its `(`).
function args(src, open) {
  const out = [];
  let depth = 0, start = open + 1;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) { out.push(src.slice(start, i).trim()); return out; }
    } else if (c === ',' && depth === 1) { out.push(src.slice(start, i).trim()); start = i + 1; }
  }
  return out;
}

let calls = 0;
for (const file of files('src/app')) {
  const src = readFileSync(file, 'utf8');
  if (!src.includes('SpaceCallManager')) continue;
  // A house call's join: (spaceId, deviceId, mediaType, e2ee, authProvider, …).
  for (const m of src.matchAll(/\b(\w+(?:\.current)?)\.join\(/g)) {
    const a = args(src, m.index + m[0].length - 1);
    if (a.length < 4 || !/'audio'|'video'|mediaType/.test(a[2])) continue;
    calls++;
    ok(a[3] !== 'undefined' && a[3] !== 'null', `${file}: ${m[1]}.join hands the E2EE hooks (${a[3].slice(0, 50)})`);
  }
}
ok(calls >= 2, `the house screen and the device scenario both join (${calls} found)`);

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
