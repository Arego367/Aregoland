// 4012z — the join dialog's „Das Haus sieht dein Hauptprofil: …" names the
// main profile once (tester 4012y on dev: „AL-T-10211 · AL-T-10211"). Without
// a display name of its own the account's name IS its AL-ID
// (`ownKnownDisplayName`), so „Name · AL-ID" doubled it.
//
//   1 no name: the AL-ID once
//   2 a name: „Name · AL-ID"
//
// MUTANT (tests/mutants/tests/main-profile-label.smoke.mjs.patch): the label
// joins both parts unchecked → ✗ 1.
//
// Lauf: npx tsx tests/main-profile-label.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const h = await import("../src/app/lib/app-helpers.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const PUB = { kty: "EC", crv: "P-256", x: "xx", y: "yy" };
localStorage.setItem("aregoland_al_id", "AL-T-10211");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "a1a1a1a1a1a1a1a1a1a1a1a1", displayName: "", publicKeyJwk: PUB }));
const noName = h.mainProfileLabel();
ok(noName === "AL-T-10211", "1: without a name the AL-ID stands once", noName);

localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "a1a1a1a1a1a1a1a1a1a1a1a1", displayName: "Berta", publicKeyJwk: PUB }));
const named = h.mainProfileLabel();
ok(named === "Berta · AL-T-10211", "2: with a name, „Name · AL-ID\"", named);

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
