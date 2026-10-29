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

const { partnerOnOtherBuild, RECEIPT_WAIT_MS, RECEIPT_RELOAD_WAIT_MS, waitForReceipt } = await import('../src/app/lib/testmode/peer.ts');

assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', '5059ca3d4'), true, 'desktop shell on an older build: reloading');
assert.equal(partnerOnOtherBuild('21e04a61a', '34ac227be'), true, 'web page on an older build');
assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', '34ac227be'), false, 'the same build: no second wait');
assert.equal(partnerOnOtherBuild('0.0.4+34ac227be', '34ac227be0f1'), false, 'a longer own commit of the same build');
assert.equal(partnerOnOtherBuild(null, '34ac227be'), false, 'no result yet: unknown, no second wait');
assert.equal(partnerOnOtherBuild('', '34ac227be'), false, 'empty version');
assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', 'unknown'), false, 'own build unknown');
assert.equal(partnerOnOtherBuild('0.0.47+34ac227be', ''), false, 'own build empty');
assert.equal(RECEIPT_WAIT_MS, 120_000, 'the first wait stays 120 s');
assert.ok(RECEIPT_RELOAD_WAIT_MS >= 120_000, 'a reload (a desktop shell swaps its update) gets at least as long again');

// 4080: media.pictures waits for all its nonces through the same door; a run
// called off ends the wait at once, with no second wait and no roles fetched.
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
