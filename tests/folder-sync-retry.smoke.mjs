// Smoke: a folder round that did not finish comes back soon (4238r; card 10 10.61)
// — `afterRound` in src/app/lib/nest/folder-sync-runner.ts.
//   1. an unfinished round plans the next try after 1 minute, then each wait
//      doubles (2, 4, 8 minutes) and stays at the 15-minute beat;
//   2. a finished round ends the retries (no timer, the next miss starts at
//      1 minute again) and clears a planned try;
//   3. each folder has its own wait.
// Before it the first round of a new folder, lost to a Nest that did not
// answer yet, waited for the 15-minute beat (Mac P61 walk 4238o: 17 minutes).
//
// Run:  npx tsx tests/folder-sync-retry.smoke.mjs
import assert from 'node:assert';

const { afterRound, RETRY_FIRST_MS } = await import('../src/app/lib/nest/folder-sync-runner.ts');
// 4459h: the waits are the core's (card 10 part `nestSeal`, cards module) — asked once it stands, as after a round in the app.
await (await import('../src/app/lib/core/app-core.ts')).whenCards();

let failed = 0;
function check(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}
const planned = [];
const cleared = [];
const schedule = (ms) => { const t = { ms }; planned.push(t); return t; };
const realClear = globalThis.clearTimeout;
globalThis.clearTimeout = (t) => { cleared.push(t); };

check('1 unfinished rounds: 1, 2, 4, 8 minutes, then the 15-minute beat', () => {
  const waits = [];
  for (let i = 0; i < 6; i++) waits.push(afterRound('a', false, schedule));
  assert.strictEqual(RETRY_FIRST_MS, 60_000);
  assert.deepStrictEqual(waits.map((w) => w / 60_000), [1, 2, 4, 8, 15, 15]);
  assert.deepStrictEqual(planned.slice(-6).map((t) => t.ms / 60_000), [1, 2, 4, 8, 15, 15]);
});

check('2 a finished round ends the retries and clears the planned try', () => {
  const before = planned.length;
  const last = planned[planned.length - 1];
  assert.strictEqual(afterRound('a', true, schedule), null);
  assert.strictEqual(planned.length, before, 'no new try planned');
  assert.ok(cleared.includes(last), 'the planned try is cleared');
  assert.strictEqual(afterRound('a', false, schedule), RETRY_FIRST_MS, 'the next miss starts at 1 minute again');
});

check('3 each folder its own wait', () => {
  afterRound('b', false, schedule);
  assert.strictEqual(afterRound('b', false, schedule), 2 * RETRY_FIRST_MS);
  assert.strictEqual(afterRound('c', false, schedule), RETRY_FIRST_MS);
});

globalThis.clearTimeout = realClear;
console.log(failed ? `folder-sync-retry: ${failed} RED` : 'folder-sync-retry: all green');
process.exit(failed ? 1 : 0);
