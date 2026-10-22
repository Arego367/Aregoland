// Check run: five roles share one partner (kind) for their call scenarios
// (3594). The partner answers „busy“ while another partner's call runs, and
// the callers ask again at random times — without a line a caller could lose
// every round and go red. The partner remembers whom it answered busy and
// since when; the one waiting longest gets the next turn.
//
// Runs as:  npx tsx tests/testmode-call-turn.smoke.mjs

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

const { callBusy, noteWaiting, WAITING_TTL_MS } = await import('../src/app/lib/testmode/partner-half.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const t0 = 1_000_000;
const ask = (from, now, waiting) => callBusy({ own: null, target: null, myId: 'kind', from, armed: [], now, waiting });

{
  const waiting = new Map();
  ok(!ask('freund', t0, waiting), 'nobody waiting → takes the call');
  // freund was answered busy first, grosseltern later.
  noteWaiting(waiting, 'freund', t0);
  noteWaiting(waiting, 'grosseltern', t0 + 5_000);
  ok(ask('grosseltern', t0 + 30_000, waiting), 'free again, but freund waits longer → grosseltern stays busy [core]');
  ok(!ask('freund', t0 + 40_000, waiting), 'freund, waiting longest, gets the turn [core]');
  ok(ask('neu', t0 + 40_000, waiting), 'a caller asking for the first time goes behind the waiting ones');
  // Asking again keeps the place in the line.
  noteWaiting(waiting, 'grosseltern', t0 + 50_000);
  ok(waiting.get('grosseltern').since === t0 + 5_000, 'asking again keeps the first ask time [core]');
  // freund took its turn (the partner half deletes it when it answers ready).
  waiting.delete('freund');
  ok(!ask('grosseltern', t0 + 60_000, waiting), 'freund served → grosseltern is next');
}
{
  const waiting = new Map();
  noteWaiting(waiting, 'freund', t0);
  noteWaiting(waiting, 'grosseltern', t0 + 5_000);
  const late = t0 + WAITING_TTL_MS + 1_000;
  ok(!ask('grosseltern', late, waiting), 'a waiter that stopped asking for longer than the TTL no longer holds the line [core]');
  noteWaiting(waiting, 'grosseltern', late);
  ok(!waiting.has('freund'), 'and is dropped from the line on the next busy answer');
}
ok(!callBusy({ own: null, target: null, myId: 'kind', from: 'x', armed: [], now: t0 }), 'without a line at all → old behaviour, takes the call');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
