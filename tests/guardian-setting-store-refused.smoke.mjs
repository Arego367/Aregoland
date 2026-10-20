// 3471 — a guardian setting the key store refused says WHY (guardian-settings.ts
// `applyGuardianSetting`, `refused`).
//
// #68 (a child phone) logged hundreds of `child_settings_update apply_null` —
// the same packages again and again, never acknowledged, and nothing in the
// report could tell a full store from any other cause. Not applied stays not
// applied (no acknowledgement, the guardian delivers again, **P16**); the result
// now carries the store's own word, and the child's diagnosis line reads
// `apply_null · store_full` / `store_blocked`.
//
// HOLDS:
//   R1  anchor: with room, the setting is applied (no `refused`)
//   R2  store full while it is applied → not applied, `refused: "full"`
//   R3  store blocked (SecurityError) → `refused: "blocked"`
//   R4  room again → the same setting is applied, no `refused`
//
// Runs as:  npx tsx tests/guardian-setting-store-refused.smoke.mjs

const store = new Map();
let refuse = null; // null | "full" | "blocked"
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuse === "full") { const e = new Error("quota"); e.name = "QuotaExceededError"; e.code = 22; throw e; }
    if (refuse === "blocked") { const e = new Error("blocked"); e.name = "SecurityError"; throw e; }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.Event = globalThis.Event || class { constructor(t) { this.type = t; } };
globalThis.dispatchEvent = () => true;

const { applyGuardianSetting } = await import("../src/app/lib/guardian-settings.ts");

let failed = 0;
const ok = (cond, msg) => {
  if (cond) console.log(`  ok  ${msg}`);
  else { failed++; console.error(`  XX  ${msg}`); }
};

const r1 = applyGuardianSetting("allow_links", "false", "guardian-1");
ok(r1.applied === true && r1.refused === undefined, `R1 anchor: with room it is applied (${JSON.stringify(r1)})`);

refuse = "full";
const r2 = applyGuardianSetting("allow_links", "true", "guardian-1");
ok(r2.applied === false && r2.refused === "full", `R2 store full → not applied, refused full (${JSON.stringify(r2)})`);

refuse = "blocked";
const r3 = applyGuardianSetting("room_likes", "true", "guardian-1");
ok(r3.applied === false && r3.refused === "blocked", `R3 store blocked → refused blocked (${JSON.stringify(r3)})`);

refuse = null;
const r4 = applyGuardianSetting("allow_links", "true", "guardian-1");
ok(r4.applied === true && r4.refused === undefined, `R4 room again → applied (${JSON.stringify(r4)})`);

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
