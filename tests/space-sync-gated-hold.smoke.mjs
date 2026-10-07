// 3004 — a plain member's newer sync whose founder-only fields were dropped
// must not make this device look up to date.
//
// THE FINDING. The founder renames the house (v6). Member M, still at v5,
// posts twice (v6, v7) with the old name. Device D hears M first: each sync is
// "newer", its name is not M's to change (kept), but its counter was stored —
// D sat at v7 and refused the founder's v6 as stale; the old name stayed until
// the founder's next change.
//
// WHAT IS MEASURED (`syncLeavesGatedFieldsOpen`, the listener then keeps its
// stored version; the rest of the sync still applies):
//   1. strictly newer + a field the sender may not set differs → hold;
//   2. the same values, or a sender that may set the field → no hold;
//   3. not newer, no local house, field missing from the payload → no hold;
//   4. defaults on both sides compare equal (no endless hold);
//   5. the listener wires it into `holdVersion2957`.
//
// Runs as:  npx tsx tests/space-sync-gated-hold.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { syncLeavesGatedFieldsOpen } = await import("../src/app/lib/space-sync-gated-hold.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

const local = { name: "Neu", description: "d", template: "school", color: "c", tags: ["a"], visibility: "public",
  features: { rooms: false }, restrictReactions: true, joinIdentityRequirement: "fullName", founderGoneAction: "dissolve" };
const member = () => false;
const founder = () => true;
const run = (incoming, over = {}) => syncLeavesGatedFieldsOpen({ local, incoming, may: member, strictlyNewer: true, ...over });

ok(run({ ...local, name: "Alt" }), "1a member's newer sync with the old name → hold the version");
ok(run({ ...local, features: { rooms: true } }), "1b … with other features → hold");
ok(run({ ...local, visibility: "private" }), "1c … with other visibility → hold");
ok(run({ ...local, tags: [] }), "1d … with other tags → hold");
ok(run({ ...local, founderGoneAction: "keep" }), "1e … with another founder-gone action → hold");
ok(!run({ ...local }), "2a same values → version taken as before");
ok(!run({ ...local, name: "Alt" }, { may: founder }), "2b the founder's sync (field applied) → no hold");
ok(!run({ ...local, name: "Alt" }, { may: (f) => f === "identity" }), "2c a role that may set the identity → no hold");
ok(!run({ ...local, name: "Alt" }, { strictlyNewer: false }), "3a not newer → nothing");
ok(!run({ ...local, name: "Alt" }, { local: undefined }), "3b first sync of a house → nothing");
ok(!run({ name: "Neu" }), "3c fields missing from the payload say nothing");
ok(!syncLeavesGatedFieldsOpen({ local: { name: "H" }, incoming: { name: "H", visibility: "private", features: {}, restrictReactions: false, founderGoneAction: "keep", tags: [] }, may: member, strictlyNewer: true }),
  "4 defaults on both sides compare equal");

{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
  ok(/const holdVersion2957 = syncLeavesDeletionsOpen\(\{[\s\S]{0,1200}\}\)\s*\|\|\s*syncLeavesGatedFieldsOpen\(\{\s*local: local2945,\s*incoming: msg as any,\s*may: may2945,/.test(src),
    "5 the listener holds the version on it");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
