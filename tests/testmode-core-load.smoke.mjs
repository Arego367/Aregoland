// Check run for 4442: a lost test-module fetch no longer takes the app down.
//
// chrome-laptop (06.11.2026) lost the first fetch of aregoland_testmode_bg.wasm
// right after a reload for new code; the run screen asked the core anyway,
// threw, and the app's error page covered every screen for hours while the run
// went on beneath it — every call red, „dieser Chat offen … Stück nie angefragt".
// Two promises:
//   * the start asks for the module again before it gives up (loadTestCoreRetrying);
//   * an error of the test mode shows nothing for a while and is put up again,
//     it never stands over the app (QuietBoundary).
//
// Runs as:  npx tsx tests/testmode-core-load.smoke.mjs

import { loadTestCoreRetrying } from '../src/app/lib/testmode/testmode-core.ts';
import { QuietBoundary, QUIET_RETRY_MS } from '../src/app/components/QuietBoundary.tsx';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const quiet = console.warn;
console.warn = () => {};

console.log('\n— the start asks for the module again —');
{
  let calls = 0;
  const waits = [];
  const loaded = await loadTestCoreRetrying(4, 500, async () => { calls++; if (calls === 1) throw new Error('lost fetch'); }, async (ms) => { waits.push(ms); });
  ok(loaded === true, 'one lost fetch, the second try loads → true');
  ok(calls === 2, 'asked twice, not more');
  ok(waits.length === 1 && waits[0] === 500, 'waited once between the two');
}
{
  let calls = 0;
  const waits = [];
  const loaded = await loadTestCoreRetrying(3, 200, async () => { calls++; throw new Error('down'); }, async (ms) => { waits.push(ms); });
  ok(loaded === false, 'never loads → false, the start goes on');
  ok(calls === 3, 'asked as often as told');
  ok(waits.join(',') === '200,400', 'the gap grows, none after the last try');
}
{
  let calls = 0;
  const loaded = await loadTestCoreRetrying(4, 500, async () => { calls++; }, async () => {});
  ok(loaded === true && calls === 1, 'loads at once → asked once');
}

console.log('\n— a test-mode error never covers the app —');
{
  ok(QuietBoundary.getDerivedStateFromError(new Error('x')).failed === true, 'an error marks the part as failed');
  const timers = [];
  const realSet = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  const realError = console.error;
  console.error = () => {};
  const b = new QuietBoundary({ name: 'TestModeHost', children: 'kids' });
  const states = [];
  b.setState = (s) => { states.push(s); b.state = { ...b.state, ...s }; };
  b.state = { failed: true };
  ok(b.render() === null, 'failed → shows nothing (not the app\'s error page)');
  b.componentDidCatch(new Error('test mode: its core module (aregoland_testmode) is not loaded'), { componentStack: '' });
  ok(timers.length === 1 && timers[0].ms === QUIET_RETRY_MS, 'and plans to put the part up again');
  timers[0].fn();
  ok(states.at(-1)?.failed === false && b.render() === 'kids', 'after the wait the part stands again');
  const b2 = new QuietBoundary({ name: 'x', retryMs: 50, children: 'k' });
  b2.componentDidCatch(new Error('y'), { componentStack: '' });
  ok(timers.at(-1).ms === 50, 'its own wait when given');
  globalThis.setTimeout = realSet;
  console.error = realError;
}

console.warn = quiet;
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
