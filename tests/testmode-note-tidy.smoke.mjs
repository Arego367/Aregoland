// 5341b/5371: in the test loop a scenario pot's deletion note lives one day,
// not 180. This drives `tidyTestNotes` over the real core.
//
//   1 an old note of a scenario pot (vault_card, recipe) → gone
//   2 a young note of a scenario pot → kept
//   3 an old cal_invitation note of a test invitation (`testlauf-…`) → gone
//   4 an old cal_invitation note of a real invitation → kept
//   5 a young test invitation's note → kept
//   6 an old note of another pot (not the scenarios') → kept
//   7 a second run within ten minutes does nothing
//
// Runs as:  npx tsx tests/testmode-note-tidy.smoke.mjs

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
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { tidyTestNotes, resetTestNoteTidy, SCENARIO_NOTE_KEEP_MS } = await import("../src/app/lib/testmode/note-tidy.ts");
const { markTombstone, tombstonedAt } = await import("../src/app/lib/device-sync-tombstones.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const now = Date.now();
const old = now - SCENARIO_NOTE_KEEP_MS - 60_000;
const young = now - 60_000;

markTombstone("vault_card", "v-old", old);
markTombstone("recipe", "r-old", old);
markTombstone("vault_card", "v-young", young);
markTombstone("cal_invitation", "testlauf-abc123", old);
markTombstone("cal_invitation", "f2b6c1e0-real-invite", old);
markTombstone("cal_invitation", "testlauf-young", young);
markTombstone("contact", "c-old", old);

resetTestNoteTidy();
const gone = tidyTestNotes(now);

ok(tombstonedAt("vault_card", "v-old") === 0 && tombstonedAt("recipe", "r-old") === 0, "1 old scenario-pot notes gone");
ok(tombstonedAt("vault_card", "v-young") > 0, "2 young scenario-pot note kept");
ok(tombstonedAt("cal_invitation", "testlauf-abc123") === 0, "3 old test invitation note gone");
ok(tombstonedAt("cal_invitation", "f2b6c1e0-real-invite") > 0, "4 real invitation note kept");
ok(tombstonedAt("cal_invitation", "testlauf-young") > 0, "5 young test invitation note kept");
ok(tombstonedAt("contact", "c-old") > 0, "6 other pot's note kept");
ok(gone === 3, "  three notes counted", `gone=${gone}`);

markTombstone("cal_invitation", "testlauf-later", old);
ok(tidyTestNotes(now + 60_000) === 0 && tombstonedAt("cal_invitation", "testlauf-later") > 0, "7 a second run within ten minutes does nothing");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
