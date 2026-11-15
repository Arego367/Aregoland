// Check run: a partner the cached list does not know is asked for again
// (3754). skript-sender's first run after `server-sender.mjs setup` went red
// at „mutual": kind held a partner list up to 5 minutes old without the new
// account, and its stranger switch dropped the request.
// The server giving no list keeps the last one (3797); with none yet it is
// asked again for a while (3924).
//
// Runs as:  npx tsx tests/testmode-partner-miss.smoke.mjs

import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { fetchPartnersPatiently, partnerListAfterFetch, partnerListStale, partnersNow } = await import('../src/app/lib/testmode/peer.ts');

const t0 = 1_000_000;
const cache = { at: t0, list: [{ role: 'kind', deviceId: 'known' }] };

assert.equal(partnerListStale(null, t0), true, 'no list yet: fetch');
assert.equal(partnerListStale(cache, t0 + 60_000), false, 'a minute-old list answers');
assert.equal(partnerListStale(cache, t0 + 5 * 60_000), true, 'five minutes: fetch again');
assert.equal(partnerListStale(cache, t0 + 60_000, 'known'), false, 'a known partner needs no fetch');
assert.equal(partnerListStale(cache, t0 + 60_000, 'new'), true, 'an unknown device asks the list again');
assert.equal(partnerListStale(cache, t0 + 10_000, 'new'), false, 'but not more than every 30 s');

// 3797: the server gives no list (its HTTP quiet) — the last one stays.
const fresh = [{ role: 'kind', deviceId: 'fresh' }];
assert.equal(partnerListAfterFetch(cache, fresh), fresh, 'the server answered: its list');
assert.equal(partnerListAfterFetch(cache, null), cache.list, 'no answer: the last list stays, the partner half still answers');
assert.equal(partnerListAfterFetch(null, null), null, 'no answer and never a list: none');

// 3924: a landing restarts the test server — the first ask is refused, a
// later one answers. A slow refusal uses up the budget instead.
{
  let now = 0;
  const sleep = async (ms) => { now += ms; };
  const clock = () => now;
  const answers = [null, null, fresh];
  let asked = 0;
  const got = await fetchPartnersPatiently(async () => { asked++; return answers.shift() ?? null; }, sleep, clock);
  assert.equal(got, fresh, 'refused twice, then the list: the list');
  assert.equal(asked, 3, 'asked until it answered');

  now = 0; asked = 0;
  const none = await fetchPartnersPatiently(async () => { asked++; return null; }, sleep, clock);
  assert.equal(none, null, 'never an answer: none');
  assert.ok(asked >= 3 && now < 60_000, `asked ${asked}× within the step's minute (${now} ms)`);

  now = 0; asked = 0;
  await fetchPartnersPatiently(async () => { asked++; now += 45_000; return null; }, sleep, clock);
  assert.equal(asked, 1, 'a slow refusal is not asked again');
}

// 4873bt: the run's count before each scenario asks ONCE and never waits —
// a refused ask is „not known" (null), the partner capability stays, and a
// scenario without partners starts at once. Its answer fills the cache.
{
  let asked = 0;
  const refused = await partnersNow(t0, async () => { asked++; return null; });
  assert.equal(refused, null, 'refused and no list yet: not known');
  assert.equal(asked, 1, 'asked once, no retry');
  asked = 0;
  const got = await partnersNow(t0 + 1_000, async () => { asked++; return fresh; });
  assert.equal(got, fresh, 'answered: the list');
  const again = await partnersNow(t0 + 2_000, async () => { asked++; return null; });
  assert.equal(again, fresh, 'a fresh list answers from the cache');
  assert.equal(asked, 1, 'no second ask while the list is fresh');
}

console.log('testmode-partner-miss: ok');
