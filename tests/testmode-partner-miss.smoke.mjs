// Check run: a partner the cached list does not know is asked for again
// (3754). skript-sender's first run after `server-sender.mjs setup` went red
// at „mutual": kind held a partner list up to 5 minutes old without the new
// account, and its stranger switch dropped the request.
// The server giving no list keeps the last one (3797).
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

const { partnerListAfterFetch, partnerListStale } = await import('../src/app/lib/testmode/peer.ts');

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

console.log('testmode-partner-miss: ok');
