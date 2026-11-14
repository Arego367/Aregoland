// Check run: what the test mode sends is what dev's server reads (3461f).
//
// The app builds the body (src/app/lib/testmode/report.ts `resultBody`), the
// server reads it (signaling-server/testgeraete.js `readResult`). Two files,
// one wire format: if a field is renamed on one side, every result is
// refused with 400 and the KZ sees nothing from the devices — silently.
//
// Runs as:  npx tsx tests/testmode-report.smoke.mjs

import { resultBody } from '../src/app/lib/testmode/report.ts';
import { readResult } from '../signaling-server/testgeraete.js';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const red = { scenario: 'chat.text', category: 'chat', sections: ['4.41', '4.42'], ok: false, failedStep: 'partner confirms', error: 'no receipt', durationMs: 1234.6, at: 1_790_000_000_000 };
const r = readResult(await resultBody(red));
ok(!r.error, `the server reads the app's body (${r.error ?? 'ok'})`);
ok(r.value?.scenario === 'chat.text' && r.value?.category === 'chat' && r.value?.ok === false, 'scenario, category and ok arrive');
ok(r.value?.failedStep === 'partner confirms' && r.value?.error === 'no receipt', 'the failed step and the error arrive');
ok(r.value?.durationMs === 1235 && r.value?.at === red.at, 'duration (whole ms) and start arrive');
ok(JSON.stringify(r.value?.sections) === '["4.41","4.42"]', 'the card sections arrive (3461aa)');
const green = readResult(await resultBody({ ...red, ok: true, failedStep: null, error: null }));
ok(!green.error && green.value.ok === true && green.value.failedStep === null && green.value.error === null, 'a green result arrives without step and error');

// 4355o: which steps ran, and why the others did not, arrive as the app named them.
const stepped = readResult(await resultBody({ ...red, ok: true, failedStep: null, error: null, steps: [{ step: 'none', ran: true }, { step: 'seal', ran: false, why: 'no own Nest entered on this device' }] }));
ok(!stepped.error && JSON.stringify(stepped.value.steps) === '[{"step":"none","ran":true},{"step":"seal","ran":false,"why":"no own Nest entered on this device"}]', 'the steps arrive: ran, and skipped with its reason (4355o)');
ok(readResult(await resultBody(red)).value?.steps === undefined, 'a result without steps (older app) still arrives');
const junk = readResult({ ...(await resultBody(red)), steps: [{ step: 'Bad Step', ran: true }] });
ok(!junk.error && junk.value.steps === undefined && junk.value.scenario === 'chat.text', 'an unreadable step list is dropped, the result still arrives (4355s)');
const notBool = readResult({ ...(await resultBody(red)), steps: [{ step: 'seal', ran: 'no' }] });
ok(!notBool.error && notBool.value.steps === undefined, 'ran not true/false: steps dropped, result kept');
// 4355s: real step ids are camelCase too (house.family parentIn …) — every id the core table names must pass.
{
  const { readFileSync } = await import('node:fs');
  const table = readFileSync(new URL('../core/src/testmode/table.rs', import.meta.url), 'utf8');
  const rowsRe = /row\("[^"]+",\s*"[^"]+",\s*&\[[^\]]*\],\s*&\[[^\]]*\],\s*&\[([^\]]*)\]/g;
  const ids = [...table.matchAll(rowsRe)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
  ok(ids.length > 100 && ids.includes('parentIn'), `the core table's step ids are read (${ids.length})`);
  const baseBody = await resultBody(red);
  const all = readResult({ ...baseBody, steps: ids.slice(0, 30).map((step) => ({ step, ran: true })) });
  const each = ids.filter((step) => readResult({ ...baseBody, steps: [{ step, ran: false, why: 'x' }] }).value?.steps?.[0]?.step !== step);
  ok(!all.error && all.value.steps?.length === 30, 'thirty real step ids arrive in one result');
  ok(each.length === 0, `every step id of the core table arrives (${each.join(', ') || 'none refused'})`);
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
