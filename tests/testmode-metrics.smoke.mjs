// Check run (3653F): the test device's figures — one row a minute through the
// result door, numbers only, the shell's own part flat — and the door takes
// nothing else (no person's text can ride along by accident).
//
// Runs as:  npx tsx tests/testmode-metrics.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.location = { hostname: 'dev.aregoland.eu', hash: '', pathname: '/', search: '' };

const { countStart, shellFigures, within, Window, metricsBody, METRICS_SCENARIO } = await import('../src/app/lib/testmode/metrics.ts');
const { readResult, readMetrics } = await import('../signaling-server/testgeraete.js');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

console.log('— page starts per build —');
ok(countStart('b1') === 1 && countStart('b1') === 2 && countStart('b1') === 3, 'each start of one build counts up');
ok(countStart('b2') === 1, 'a new build starts at 1 again');
const { markHidden, CLOSED_HIDDEN_MS } = await import('../src/app/lib/testmode/metrics.ts');
markHidden('b2', 1, 1_000);
ok(countStart('b2', 1_000 + CLOSED_HIDDEN_MS) === 1, 'a start after the page was closed in the background is no restart (3720)');
markHidden('b2', 1, 5_000);
ok(countStart('b2', 5_400) === 2, 'a start right after going hidden (a reload) counts');
markHidden('b2', 2, 9_000); markHidden('b2', 2, null);
ok(countStart('b2', 60_000) === 3, 'a page back in front that dies counts');
// 4681: the Linux shell renews an aged web process itself (webRenewals) — that start is no restart.
ok(countStart('b3', 0, 0) === 1, 'a new build starts at 1 (shell renewals 0)');
ok(countStart('b3', 0, 1) === 1, 'a start after the shell renewed its web process is no restart (4681)');
markHidden('b3', 1, 70_000);
ok(countStart('b3', 70_400, 1) === 2, 'a reload with no new renewal still counts');
ok(countStart('b3', 80_000, 2) === 2, 'the renewal count survives markHidden, and the next renewal is skipped too');
ok(countStart('b3', 90_000, 0) === 3, 'a shell that started again (count back at 0) is a restart');
ok(countStart('b3', 95_000, null) === 4, 'a shell without the figure counts every start');
// 4890: a script driver's run killed hard hands its start time in (killed-run.mjs) — the sealed record holds no hiddenAt.
ok(countStart('b4', 100_000) === 1 && countStart('b4', 200_000, null, 150_000) === 1, 'a start after a hard-killed script run is no restart (4890)');
ok(countStart('b4', 200_500, null, 200_000) === 2, 'a killed run that began right before still counts');
markHidden('b4', 2, 300_000);
ok(countStart('b4', 300_500, null, 100_000) === 3, "the page's own hiddenAt wins over the driver's time");
ok(countStart('b5', 400_000, null, 100_000) === 1, 'a new build starts at 1, killed run or not');

// 5272: browser-roles.ps1 renew opens the page as #testwelt=1&erneuert=<ms>, the time it ended the old browser.
const { renewedAtFromHash, RENEWED_MAX_AGE_MS } = await import('../src/app/lib/testmode/metrics.ts');
const T = 1_795_500_000_000;
ok(renewedAtFromHash(`#testwelt=1&erneuert=${T}`, T + 6_000) === T, 'the renewal time is read from the fragment');
ok(renewedAtFromHash(`#testwelt=1&erneuert=${T}`, T + RENEWED_MAX_AGE_MS + 1) === null, 'an old renewal fragment is no closed time');
ok(renewedAtFromHash(`#testwelt=1&erneuert=${T + 1_000}`, T) === null, 'a renewal time in the future is refused');
ok(renewedAtFromHash('#testwelt=1', T) === null && renewedAtFromHash(`#testwelt=1&erneuert=${T}x`, T) === null, 'no or a broken figure is no renewal');
ok(countStart('b6', T - 60_000) === 1 && countStart('b6', T + 6_000, null, renewedAtFromHash(`#testwelt=1&erneuert=${T}`, T + 6_000)) === 1, 'a start after the daily browser renewal is no restart (5272)');
ok(countStart('b6', T + 70_000, null, null) === 2, 'a reload after it still counts');

console.log('\n— the window —');
const w = new Window(0, true);
w.lateness(30); w.longTask(80); w.longTask(250);
w.visibility(10_000, false);
w.lateness(9_000); // hidden: a throttled timer is no block
const t = w.take(60_000);
ok(t.vis === 10_000 && t.hid === 50_000, 'visible and hidden time add up to the window');
ok(t.lt === 2 && t.ltMax === 250 && t.drift === 30, 'long tasks counted, the longest kept, drift only while visible');
ok(w.take(61_000).lt === 0, 'the next window starts empty');

console.log('\n— the shell\'s part —');
const sh = shellFigures({ memFootprint: 123456789, thermal: 'serious', charging: false, nested: { a: 1 }, 'bad key': 1, long: 'x'.repeat(41), arr: [1] });
ok(sh && sh.memFootprint === 123456789 && sh.thermal === 'serious' && sh.charging === false, 'numbers, words and booleans are kept');
ok(sh && !('nested' in sh) && !('bad key' in sh) && !('long' in sh) && !('arr' in sh), 'nested, odd keys, long words and lists are left out');
ok(shellFigures(null) === null && shellFigures([1]) === null, 'no object, no part');
// 3653bf: a shell question that never answers gives null in time; one that fails too.
ok(await within(new Promise(() => {}), 50, null) === null, 'a hanging shell question does not hold the row [core]');
ok(await within(Promise.reject(new Error('x')), 50, null) === null && await within(Promise.resolve(7), 50, null) === 7, 'a failed question is null, an answer is kept');

console.log('\n— the door —');
const figures = { v: 1, up: 1, starts: 1, vis: 1, hid: 0, heap: null, heapLimit: null, lt: null, ltMax: null, drift: 4, online: true, shell: sh };
const body = metricsBody(figures, 1792760000000, { platform: 'android', version: '0.0.70+abc' });
const r = readResult(body);
ok(!r.error && r.value.scenario === METRICS_SCENARIO && r.value.metrics?.shell?.thermal === 'serious', 'the door takes a figures row as it is sent [core]');
ok(readResult({ ...body, metrics: undefined }).value?.metrics === null, 'a scenario result carries no figures');
// 3653bf: what does not fit is left out and counted; the row itself is kept.
{ const r = readMetrics({ a: 'x'.repeat(41), b: 2 }); ok(r.value && !('a' in r.value) && r.value.b === 2 && r.value.dropped === 1, 'a long text is left out, the row kept [core]'); }
{ const r = readMetrics({ a: { b: { c: 1 }, d: 1 } }); ok(r.value && r.value.a.d === 1 && !('b' in r.value.a) && r.value.dropped === 1, 'a second level of nesting is left out'); }
{ const r = readMetrics({ a: [1, 2] }); ok(r.value && !('a' in r.value) && r.value.dropped === 1, 'a list is left out'); }
{ const r = readMetrics(Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`k${i}`, i]))); ok(r.value && Object.keys(r.value).length === 40 && !('k40' in r.value), 'more than 40 keys: the first 40 are kept'); }
ok(readMetrics([1]).error === 'bad_metrics' && readMetrics('x').error === 'bad_metrics', 'figures that are no object are refused');

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
