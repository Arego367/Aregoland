// 5414 — the extension's stand-in for `arego-code.ts`
// (`extension/src/stand-ins/arego-code.ts`) against the core's vectors
// (native/shared/generated/vectors/people-small.json, op `stamp`).
//
// Since 4458b `arego-code.ts` asks the core (card 4, part `wire`) to stamp a
// QR code; the extension carries no core and stamps its vault pairing offer
// with its own TS copy of `core/src/cards/people/wire.rs` `stamp`. The core is
// held to the same file (`core/tests/vectors_people_small.rs`); this run holds
// the stand-in to it, so a letter the core changes cannot drift past the
// extension.
//
//   1 every `stamp` step of the vectors gives the vectors' text
//   2 the vectors cover all five types, `vault` (the extension's own) among them
//   3 an unknown type is refused, not stamped
//
// MUTANT (tests/mutants/tests/extension-arego-code.smoke.mjs.patch): the
// stand-in stamps a vault offer with `d` (device) → ✗ 1 (and a vault offer
// would be read as a device and handed the whole account).
//
// Lauf: npx tsx tests/extension-arego-code.smoke.mjs

import { readFileSync } from 'node:fs';

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/people-small.json', import.meta.url), 'utf8'));
const { stampAregoCode } = await import('../extension/src/stand-ins/arego-code.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

const steps = v.steps.filter((s) => s.op === 'stamp');
let same = 0;
for (const s of steps) {
  let got;
  try { got = stampAregoCode(s.type, s.body); } catch (e) { got = { error: String(e) }; }
  if (s.error == null ? got === s.ret : typeof got === 'object') same++;
  else console.log(`     ${s.type} ${JSON.stringify(s.body)}: ${JSON.stringify(got)} ≠ ${JSON.stringify(s.ret)}`);
}
ok(`1 every stamp step as the core (${same}/${steps.length})`, steps.length > 0 && same === steps.length);

const types = new Set(steps.map((s) => s.type));
ok(`2 vectors cover the five types (${[...types].join(', ')})`, ['contact', 'device', 'space', 'child', 'vault'].every((t) => types.has(t)));

let refused = false;
try { stampAregoCode('toString', 'x'); } catch { refused = true; }
ok('3 an unknown type is refused', refused);

if (failed) { console.log(`\n${failed} FAIL`); process.exit(1); }
console.log('\nall ok');
