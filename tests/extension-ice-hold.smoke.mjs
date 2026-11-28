// 5410 — the extension's stand-in for `ice-hold-core.ts`
// (`extension/src/stand-ins/ice-hold-core.ts`) against the core's vectors
// (native/shared/generated/vectors/id-frame.json, the `ice` steps).
//
// `device-sync-mesh.ts` holds a link's ICE candidates before the answer
// through `holdIce`, which asks the core (card App, part `idframe`,
// `iceHold`: at most 64, the oldest out). The extension carries no core and
// holds with its own TS copy of the bound. The core is held to the same file
// (`core/tests/vectors_id_frame.rs`); this run replays every `ice` step's
// marks with the stand-in, and floods it as `attack_id_frame.rs` floods the core.
//
//   1 every `ice` step: held and added after each mark, the added order
//   2 a flood of 10,000 leaves 64 held, the newest ones
//
// MUTANT (tests/mutants/tests/extension-ice-hold.smoke.mjs.patch): the
// stand-in holds 65 → ✗ 2.
//
// Lauf: npx tsx tests/extension-ice-hold.smoke.mjs

import { readFileSync } from 'node:fs';

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/id-frame.json', import.meta.url), 'utf8'));
const { holdIce } = await import('../extension/src/stand-ins/ice-hold-core.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 1 — the vectors' steps.
const steps = v.steps.filter((s) => s.fn === 'ice');
ok('1 the vectors hold four ice steps', steps.length === 4);
for (const s of steps) {
  const want = JSON.parse(s.marks);
  let held = [];
  const added = [];
  const marks = [];
  for (const [label] of want) {
    const cand = label.split(' ')[0];
    if (label.endsWith('without a line') || label.endsWith('before the answer')) holdIce(held, cand);
    else if (label === 'the answer') { added.push(...held); held = []; }
    else if (label.endsWith('after the answer')) added.push(cand);
    marks.push([label, held.length, added.length]);
  }
  ok(`1 ${s.name}: marks`, same(marks, want));
  ok(`1 ${s.name}: added`, same(added, JSON.parse(s.added)));
}

// 2 — a flood.
const held = [];
for (let i = 0; i < 10_000; i++) holdIce(held, `c${i}`);
ok('2 ten thousand leave 64 held', held.length === 64);
ok('2 the newest stay', held[0] === 'c9936' && held[63] === 'c9999');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('extension-ice-hold: all ok');
