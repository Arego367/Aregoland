// 4220 Stage 1 part 6 — „zuletzt gesehen" and running state of my Nest
// (`src/app/lib/nest/nest-seen.ts`, stamped by the one door `nestFetch`).
//
// Held here:
//   [core] an answer of the Nest through `nestFetch` — even a refusal — stamps
//          its „zuletzt gesehen" under its device id and makes it „running"
//   [core] a request that reached nobody stamps nothing
//   [core] „running" ends when no answer came for NEST_RUNNING_MS; the last
//          seen time stays
//   [core] an address no Nest of mine stands behind stamps nothing
//   [core] 5121: the way of the last answer — at the address — is kept per
//          address, also where no device id stands behind it yet
//
// Runs as:  npx tsx tests/nest-seen.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
const seen = await import('../src/app/lib/nest/nest-seen.ts');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const NEST = 'AC-NEST-SEEN-0000-0000-0000-0001';
const BASE = 'https://nest.seen.test:8443';
seen.setNestIdResolver((origin) => (origin === BASE ? NEST : null));

let answer = 'refuse';
globalThis.fetch = async (url) => {
  if (answer === 'down') throw new TypeError('fetch failed');
  return new Response('{"ok":false}', { status: answer === 'refuse' ? 401 : 200 });
};
const call = async (url = `${BASE}/nest/settings`) => { try { return await nestFetch(url, { method: 'GET' }, 'tok', { force: true }); } catch { return null; } };

ok(seen.nestLastSeen(NEST).lastSeen === null && !seen.nestLastSeen(NEST).running, 'setup: never seen, not running');
answer = 'down';
await call();
ok(seen.nestLastSeen(NEST).lastSeen === null && !seen.nestLastSeen(NEST).running, '[core] a request that reached nobody stamps nothing');
answer = 'refuse';
const res = await call();
const s1 = seen.nestLastSeen(NEST);
ok(res?.status === 401 && s1.running && typeof s1.lastSeen === 'string', '[core] a refusal is an answer: seen and running');
ok(events.some((e) => e.type === seen.NEST_SEEN_EVENT && e.detail?.nestId === NEST), '[core] …and the change is announced');
const later = seen.nestLastSeen(NEST, Date.now() + seen.NEST_RUNNING_MS + 1);
ok(!later.running && later.lastSeen === s1.lastSeen, '[core] without an answer for NEST_RUNNING_MS it no longer runs; the last seen time stays');
await call('https://someone-else.test/nest/settings');
ok(seen.nestLastSeen('AC-OTHER').lastSeen === null, '[core] an address without a Nest of mine stamps nothing');
ok(seen.nestLastRoute(`${BASE}/x`) === 'address', '[core] 5121: an answer at the address is kept as the way it came');
ok(seen.nestLastRoute('https://someone-else.test/') === 'address', '[core] 5121: …per address, also without a device id behind it');
ok(events.some((e) => e.type === seen.NEST_SEEN_EVENT && e.detail?.nestId === null), '[core] 5571: …and its new way is announced without a Nest name (the page reads it at once, not after 30 s)');
const before = events.length;
await call('https://someone-else.test/nest/settings');
ok(events.length === before, '[core] 5571: the same way again announces nothing');
ok(seen.nestLastRoute('https://never-asked.test/') === null, '[core] 5121: an address that never answered has no way');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
