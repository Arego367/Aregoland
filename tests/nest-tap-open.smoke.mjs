// Smoke 5665i — a tapped COARSE Nest notice (wake kind `nest`, target
// `{screen:"nest"}` without a Nest) opens that Nest's page, not the Wolke list
// (P240 on the Galaxy, card 10 10.60/10.62).
//   1. One Nest entered → that Nest.
//   2. Several, this device announced a reason for the second → the second.
//   3. Several, nothing known → null (the list stays, the person picks).
//
// CROSS-CHECKED: with `if (endpoints.length === 1) return endpoints[0];` taken
// out of nestToOpenOnTap, 1 goes red.
//
// Run: npx tsx tests/nest-tap-open.smoke.mjs

let store = new Map();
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
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.removeEventListener = bus.removeEventListener.bind(bus);
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.indexedDB ??= { open() { const r = {}; queueMicrotask(() => { r.error = new Error("no idb"); r.onerror?.(); }); return r; } };

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`ok: ${m}`); } else { fail++; console.log(`FAIL: ${m}`); } };

const { nestToOpenOnTap } = await import("../src/app/lib/nest/nest-attention-notice.ts");

const a = { url: "http://127.0.0.1:8765", deviceId: "nestA" };
const b = { url: "http://192.168.1.9:8765", deviceId: "nestB" };

ok(nestToOpenOnTap([a])?.url === a.url, "1: the only Nest is opened");

localStorage.setItem("aregoland_nest_attention_announced", JSON.stringify({ nestB: ["reboot"] }));
ok(nestToOpenOnTap([a, b])?.url === b.url, "2: of several, the one this device announced");

localStorage.removeItem("aregoland_nest_attention_announced");
ok(nestToOpenOnTap([a, b]) === null, "3: several, nothing known → the list stays");
ok(nestToOpenOnTap([]) === null, "3: no Nest → nothing to open");

console.log(`\nnest-tap-open: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
