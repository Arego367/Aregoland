// Check run: two test devices whose call scenarios meet never call each other
// at the same moment (3483). The partner half answers an announced call
// „busy“ (`<nonce>b`) while its own device calls, while another partner's call
// is due here, while it waits for its own partner's answer, and — when two
// announce to each other at once — on the lower id, which then calls first.
//
// Runs as:  npx tsx tests/testmode-call-busy.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { callBusy, busyNonce } = await import('../src/app/lib/testmode/partner-half.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const now = 1_000_000;
const ask = (o) => callBusy({ own: null, target: null, myId: 'm', from: 'x', armed: [], now, ...o });

ok(!ask({}), 'nothing of its own → takes the call');
ok(ask({ own: 'calling' }), 'calling itself → busy [core]');
ok(ask({ armed: [['other', { until: now + 60_000 }]] }), 'another partner’s call is due here → busy [core]');
ok(!ask({ armed: [['x', { until: now + 60_000 }]] }), 'the same partner asking again → not busy');
ok(!ask({ armed: [['other', { until: now - 1 }]] }), 'an expired announcement does not count');
// Both announce at once: exactly one of the two takes the other's call.
const aBusy = callBusy({ own: 'announcing', target: 'b', myId: 'a', from: 'b', armed: [], now });
const bBusy = callBusy({ own: 'announcing', target: 'a', myId: 'b', from: 'a', armed: [], now });
ok(aBusy && !bBusy, 'both announcing to each other → the lower id says busy and calls first, the higher one takes it [core]');
ok(ask({ own: 'announcing', target: 'other', myId: 'z' }), 'waiting for another partner’s answer → busy, whatever the ids');
// 3483au: between two tries a device is no longer „announcing“, so a ring of devices asking each other does not lock up.
ok(!ask({ own: null, target: null }), 'waiting to ask again → takes the call [core]');
ok(busyNonce('abcd1234') === 'abcd1234b', 'the busy receipt is the nonce with „b“');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
