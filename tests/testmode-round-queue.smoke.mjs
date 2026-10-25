// Check run for the device's queue the KZ's tab „Testgeräte“ shows (3815,
// card 0 App Module 0.130 „The round turns“).
//
// The promise: `roundQueue` is the device's own order — its `vorn`/`reihe`
// entries are exactly what `orderRound` over `runnableScenarios` runs, with
// the change that lifted each, then the ones waiting for their `everyMs`
// (soonest first), then the ones the device lacks a capability for.
//
// Runs as:  npx tsx tests/testmode-round-queue.smoke.mjs

import { orderRound, roundQueue, runnableScenarios } from '../src/app/lib/testmode/scenarios.ts';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const sc = (id, sections, o = {}) => ({ id, category: 'chat', needs: [], steps: [], sections, run: async () => {}, ...o });
const catalog = [
  sc('chat.a', ['2.1']),
  sc('chat.b', ['4.30']),
  sc('chat.c', ['6.73']),
  sc('chat.d', ['6.91']),
  sc('chat.slow', ['4.30'], { everyMs: 1000 }),
  sc('chat.slower', ['2.1'], { everyMs: 5000 }),
  sc('chat.push', ['2.4.9'], { needs: ['push', 'partner'] }),
];
const runs = {
  'chat.a': { at: 100, loadedAt: 50 }, 'chat.b': { at: 300, loadedAt: 50 }, 'chat.c': { at: 200, loadedAt: 50 },
  'chat.slow': { at: 9500, loadedAt: 50 }, 'chat.slower': { at: 9000, loadedAt: 50 },
};
const last = (id) => runs[id];
const caps = new Set(['partner']);
const now = 10_000;
const touched = { '4.30': 500, '6.*': 400 };

console.log('\n— the queue is the device\'s own order —');
{
  const q = roundQueue(catalog, caps, touched, last, 1000, now);
  const head = q.filter((e) => e.st === 'vorn' || e.st === 'reihe').map((e) => e.id);
  const device = orderRound(runnableScenarios(catalog, caps, {}, (id) => last(id)?.at, now), touched, last, 1000).map((s) => s.id);
  ok(head.join(',') === device.join(','), `vorn+reihe = what the loop runs (${head.join(',')})`);
  ok(head.join(',') === 'chat.d,chat.c,chat.b,chat.a', 'the oldest change first (never run before run inside it), then the turning rest');
  const c = q.find((e) => e.id === 'chat.c');
  ok(c.st === 'vorn' && c.s === '6.*' && c.t === 400, 'a lifted one names the change: section and time');
  ok(q.find((e) => e.id === 'chat.a').st === 'reihe' && q.find((e) => e.id === 'chat.d').st === 'vorn', 'a whole card lifts a never-run scenario too, the untouched one turns');
}

console.log('\n— pauses and missing capabilities —');
{
  const q = roundQueue(catalog, caps, touched, last, 1000, now);
  const pause = q.filter((e) => e.st === 'pause');
  ok(pause.map((e) => e.id).join(',') === 'chat.slow,chat.slower', 'waiting ones after the runnable, the soonest due first');
  ok(pause[0].due === 10_500 && pause[1].due === 14_000, 'due = last run + everyMs');
  const not = q.filter((e) => e.st === 'nicht');
  ok(not.length === 1 && not[0].id === 'chat.push' && not[0].needs.join(',') === 'push', 'not on this device names only the missing capability');
  ok(q.length === catalog.length && new Set(q.map((e) => e.id)).size === catalog.length, 'every scenario stands exactly once');
  const later = roundQueue(catalog, caps, touched, last, 1000, 20_000);
  ok(later.filter((e) => e.st === 'pause').length === 0, 'a pause that is over goes back into the turning list');
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
