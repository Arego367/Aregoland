// Smoke (5927m): a Nest's code typed in „Gerät verbinden“ is recognised and
// opens „Nest hinzufügen“ with it. Run: npx tsx tests/nest-pair-open.smoke.mjs
//
// Before 5927 that field answered a Nest code with „Das ist kein gültiger
// Geräte-Code …“ and no word where it belongs (Aras, 05.12.2026).
//   1. the 12 characters as the terminal prints them (6 – 6, spaced) are a Nest code;
//   2. pasted plainly, lower case, or with a plain dash too;
//   3. 6 characters, 13 characters, a device code (AG1…) and a contact text are not;
//   4. openNestPairWithCode sends the event App.tsx listens to, carrying the code.

//   The rule is the core's (card 10 part `nestCard`, `pasteCode`); this asks it through the adapter.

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
const { nestCodeFromText, openNestPairWithCode, NEST_PAIR_OPEN_EVENT } = await import('../src/app/lib/nest/nest-pair-open.ts');

assert.strictEqual(nestCodeFromText('K 7 P 2 Q X – 9 D M R 4 T'), 'K7P2QX9DMR4T');
console.log('  ok  the terminal line is a Nest code');
assert.strictEqual(nestCodeFromText('k7p2qx9dmr4t'), 'K7P2QX9DMR4T');
assert.strictEqual(nestCodeFromText(' K7P2QX-9DMR4T\n'), 'K7P2QX9DMR4T');
console.log('  ok  plain, lower case, plain dash');
for (const no of ['K7P2QX', 'K7P2QX9DMR4TA', 'K7P2QX9DMR40', 'AG1dQ2hlY2tzdW1tZWQtZGV2aWNlLWNvZGU', 'Hallo Welt 1234', '']) {
  assert.strictEqual(nestCodeFromText(no), null, `not a Nest code: ${JSON.stringify(no)}`);
}
console.log('  ok  other texts are not Nest codes');

const seen = [];
window.addEventListener(NEST_PAIR_OPEN_EVENT, (e) => seen.push(e.detail?.code));
openNestPairWithCode('K7P2QX9DMR4T');
assert.deepStrictEqual(seen, ['K7P2QX9DMR4T']);
console.log('  ok  the open event carries the code');

console.log('nest-pair-open: all green');
