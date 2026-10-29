// Check run: a partner's receipt is waited for once more while the partner
// still runs another build — it is reloading for the new code (4073). 29.10
// elternteil sent its picture on 5059ca3d4 at 15:12Z, freund took that build
// only at 15:16Z, and media.picture went red after 120 s.
//
// Runs as:  npx tsx tests/testmode-receipt-reload.smoke.mjs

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

const { pageJustStarted, partnerOnOtherBuild, partnerReloadedDuringWait, YOUNG_PAGE_MS, RECEIPT_WAIT_MS, RECEIPT_RELOAD_WAIT_MS, waitForReceipt } = await import('../src/app/lib/testmode/peer.ts');

assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', '5059ca3d4'), true, 'desktop shell on an older build: reloading');
assert.equal(partnerOnOtherBuild('21e04a61a', '34ac227be'), true, 'web page on an older build');
assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', '34ac227be'), false, 'the same build: no second wait');
assert.equal(partnerOnOtherBuild('0.0.4+34ac227be', '34ac227be0f1'), false, 'a longer own commit of the same build');
assert.equal(partnerOnOtherBuild(null, '34ac227be'), false, 'no result yet: unknown, no second wait');
assert.equal(partnerOnOtherBuild('', '34ac227be'), false, 'empty version');
assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', 'unknown'), false, 'own build unknown');
assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', ''), false, 'own build empty');
// 4083: freund named the new build nine seconds before elternteil's wait ended —
// the build it ran when the pictures went out still counts as a reload.
assert.equal(partnerReloadedDuringWait('0.0.47+34ac227be', '0.0.47+425bd60a9', '425bd60a9'), true, 'reloaded onto this build during the wait');
assert.equal(partnerReloadedDuringWait('0.0.47+425bd60a9', '0.0.47+34ac227be', '425bd60a9'), true, 'still on another build at the end');
assert.equal(partnerReloadedDuringWait('0.0.47+425bd60a9', '0.0.47+425bd60a9', '425bd60a9'), false, 'the same build throughout: no second wait');
assert.equal(partnerReloadedDuringWait(null, null, '425bd60a9'), false, 'no result either time');
// 4088: freund sent its picture one second after its own page start, both on
// the same build — a page that only just started gets the second wait too.
assert.equal(pageJustStarted(1_000), true, 'sent a second after the page start');
assert.equal(pageJustStarted(YOUNG_PAGE_MS - 1), true, 'just inside the young time');
assert.equal(pageJustStarted(YOUNG_PAGE_MS), false, 'a page that has run a minute: no second wait for that');
assert.equal(pageJustStarted(30 * 60_000), false, 'a long-running page');
assert.equal(pageJustStarted(Number.NaN), false, 'no clock: unknown, no second wait');
assert.equal(pageJustStarted(-5), false, 'a clock that runs backwards');
assert.equal(RECEIPT_WAIT_MS, 120_000, 'the first wait stays 120 s');
assert.ok(RECEIPT_RELOAD_WAIT_MS >= 120_000, 'a reload (a desktop shell swaps its update) gets at least as long again');

// 4080: media.pictures waits for all its nonces through the same door; a run
// called off ends the wait at once, with no second wait.
{
  const { setTestBridge } = await import('../src/app/lib/testmode/app-bridge.ts');
  setTestBridge({ identity: { deviceId: 'me' } });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(waitForReceipt({ role: 'grosseltern', deviceId: 'peer' }, ['a', 'b', 'c'], ac.signal, 'nicht alle Bilder bestätigt', 180_000), /abgebrochen/);
  setTestBridge(null);
}
assert.equal(waitForReceipt.length, 4, 'nonces, signal, what — and the first wait as an optional fifth');

console.log('testmode-receipt-reload: ok');
