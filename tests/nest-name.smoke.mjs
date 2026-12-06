// Smoke (5927n): the name a Nest is shown under in „Wolke → Geräte“.
// Run: npx tsx tests/nest-name.smoke.mjs
//
// Before 5927 the Nest stood there as „Gerät 2“ (server row) and again under
// its address (native row) — Aras could not tell which one was his Nest
// (05.12.2026). Build order 5927j point 8: its own name („aregohome“).
//   1. the default „Nest (aregohome)“ shows as „aregohome“;
//   2. a name the person gave stays as it is (trimmed);
//   3. no name: the host; nothing usable: null (the row then says „Nest“).

//   The rule is the core's (card 10 part `nestCard`, `shownName`); this asks it through the adapter.

import assert from 'node:assert';
// The real core (card 10 part `nestCard`) answers; a page-like world around it.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const target = new EventTarget();
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = (...a) => target.addEventListener(...a);
globalThis.removeEventListener = (...a) => target.removeEventListener(...a);
globalThis.dispatchEvent = (e) => target.dispatchEvent(e);
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { nestNameFrom } = await import('../src/app/lib/nest/nest-name.ts');

assert.strictEqual(nestNameFrom({ name: 'Nest (aregohome)', host: 'aregohome' }), 'aregohome');
assert.strictEqual(nestNameFrom({ name: 'Nest ( keller-pi )' }), 'keller-pi');
console.log('  ok  the default name shows its host part');
assert.strictEqual(nestNameFrom({ name: '  Speicher im Keller ', host: 'pi' }), 'Speicher im Keller');
assert.strictEqual(nestNameFrom({ name: 'Nest' }), 'Nest');
console.log('  ok  a given name stays');
assert.strictEqual(nestNameFrom({ name: '', host: ' aregohome ' }), 'aregohome');
assert.strictEqual(nestNameFrom({ name: '   ' }), null);
assert.strictEqual(nestNameFrom(null), null);
console.log('  ok  no name: the host, else nothing');

console.log('nest-name: all green');
