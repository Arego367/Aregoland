// 4460f — the extension's stand-in for `passwords/domain-match.ts`
// (`extension/src/stand-ins/domain-match.ts`) against the core's vectors
// (native/shared/generated/vectors/domain-match.json).
//
// Since 4460f the app's `domain-match.ts` asks the core (card 13, part
// `domain`); the extension carries no core and matches its vault entries and
// passkey rpIds with its own TS copy of `core/src/cards/passwords/domain.rs`.
// The core is held to the same file (`core/tests/vectors_domain_match.rs`);
// this run holds the stand-in to it, so a rule the core changes cannot drift
// past the extension.
//
//   1 every step of the vectors gives the vectors' answer (or throws the same)
//   2 the vectors cover a shared host, a match, a refusal and a throw
//   3 the stand-in's list is the core's list (`public_suffix_list.txt`)
//
// MUTANT (tests/mutants/tests/extension-domain-match.smoke.mjs.patch): the
// stand-in counts every public suffix as one label → ✗ 1 (alice.github.io and
// mallory.github.io would be one site again).
//
// Lauf: npx tsx tests/extension-domain-match.smoke.mjs

import { readFileSync } from 'node:fs';

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/domain-match.json', import.meta.url), 'utf8'));
const D = await import('../extension/src/stand-ins/domain-match.ts');
const { PUBLIC_SUFFIX_RULES } = await import('../src/app/lib/passwords/public-suffix-data.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const val = (t) => (t === undefined ? undefined : JSON.parse(t));

const run = (s) => {
  switch (s.op) {
    case 'host': return D.hostOf(val(s.value));
    case 'registrable': return D.registrableDomain(val(s.host));
    case 'registrableOrNull': return D.registrableDomainOrNull(val(s.host));
    case 'matches': return D.entryMatches(val(s.hint), val(s.web), val(s.pkg));
    default: throw new Error(`no op ${s.op}`);
  }
};

const steps = v.scenarios.flatMap((sc) => sc.steps);
let same = 0;
for (const s of steps) {
  let got;
  try { got = JSON.stringify(run(s)); } catch (e) { got = { throws: e.name }; }
  if (JSON.stringify(got) === JSON.stringify(s.ret)) same++;
  else console.log(`     ${s.op} ${JSON.stringify(s)}: ${JSON.stringify(got)}`);
}
ok(`1 every step as the core (${same}/${steps.length})`, steps.length > 0 && same === steps.length);

const has = (f) => steps.some(f);
ok('2 a shared host, a match, a refusal and a throw are covered',
  has((s) => s.op === 'registrable' && s.ret === '"alice.github.io"') && has((s) => s.op === 'matches' && s.ret === 'true')
  && has((s) => s.op === 'matches' && s.ret === 'false') && has((s) => typeof s.ret === 'object'));

const core = readFileSync(new URL('../core/src/cards/passwords/public_suffix_list.txt', import.meta.url), 'utf8')
  .split('\n').filter((l) => l && !l.startsWith('//')).join('\n');
ok(`3 the stand-in's list is the core's (${PUBLIC_SUFFIX_RULES.split('\n').length} rules)`, core === PUBLIC_SUFFIX_RULES);

if (failed) { console.log(`\nextension-domain-match: ${failed} red`); process.exit(1); }
console.log('\nextension-domain-match: all green');
