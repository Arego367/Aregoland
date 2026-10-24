// 2961e / 2961s (test written in 3006a) — the TURN credential fetch carries
// the session token, waits for one, and asks again when a new one arrives.
//
// Since 2961e the server hands relay credentials only to a signed-in device
// (`x-session-token`). The client (src/app/lib/turn-credentials.ts since 3724,
// re-exported by p2p-manager.ts; `runTurnFetch`
// and `initTurnPrefetch`) therefore:
//   1  does not ask at all without a token (the answer would be a 401)
//   2  asks as soon as the first token arrives (SESSION_TOKEN_CHANGED_EVENT)
//   3  … with the token in the `x-session-token` header
//   4  … and never in the address
//   5  a stale token (e.g. from the last run) is asked with once, the server refuses …
//   6  … and a NEW token makes it ask again at once, with the new token
//   7  the same token set again (no change) does not ask again
//
// Driven against the real module; only `fetch` is replaced.
//
// Run: npx tsx tests/turn-session-refetch.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.removeEventListener = bus.removeEventListener.bind(bus);
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
Object.defineProperty(globalThis, 'navigator', {
  value: { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36', onLine: true },
  configurable: true,
});

// The server: 401 for the stale token, credentials for any other.
const turnCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes('/turn-credentials')) {
    const h = init?.headers ?? {};
    const token = typeof h.get === 'function' ? h.get('x-session-token') : h['x-session-token'];
    turnCalls.push({ url: u, token: token ?? null });
    if (token === 'tok-stale') return { ok: false, status: 401, json: async () => ({ error: 'session_required' }) };
    return { ok: true, status: 200, json: async () => ({ urls: ['turn:turn.example:3478'], username: 'u', credential: 'c', ttl: 3600 }) };
  }
  return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
};

let passed = 0;
let failed = 0;
let n = 0;
function ok(cond, label) {
  n++;
  if (cond) { passed++; console.log(`  ok ${n}  ${label}`); }
  else { failed++; console.error(`  XX ${n}  ${label}`); }
}
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

const { initTurnPrefetch } = await import('../src/app/lib/p2p-manager.ts');
const { setSessionToken, clearSessionToken } = await import('../src/app/auth/session-token.ts');

// Part 1: a cold start with no token at all.
clearSessionToken();
initTurnPrefetch();
await settle();
ok(turnCalls.length === 0, `no token → no request (got ${turnCalls.length})`);

setSessionToken('tok-1');
await settle();
ok(turnCalls.length === 1, `the first token makes it ask (got ${turnCalls.length})`);
ok(turnCalls[0]?.token === 'tok-1', `the token rides in x-session-token (got ${JSON.stringify(turnCalls[0]?.token)})`);
ok(!!turnCalls[0] && !/tok-1/.test(turnCalls[0].url), 'the token is not in the address');

// Part 2: the token from the last run is stale; the WS login brings a new one.
setSessionToken('tok-stale');
await settle();
const staleAsk = turnCalls.at(-1);
ok(turnCalls.length === 2 && staleAsk?.token === 'tok-stale', 'a stale token is asked with once (and refused by the server)');

setSessionToken('tok-2');
await settle();
ok(turnCalls.length === 3 && turnCalls.at(-1)?.token === 'tok-2', `a new token asks again at once, with the new token (got ${JSON.stringify(turnCalls.map((c) => c.token))})`);

setSessionToken('tok-2');
await settle();
ok(turnCalls.length === 3, `the same token again does not ask again (got ${turnCalls.length})`);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
