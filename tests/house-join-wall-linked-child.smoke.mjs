// 2956aq (CEO on 2956ap, after Aras 1714) — a child at level 0 WITH a
// confirmed guardian is past the age wall for house joins: redeeming a house
// code opens the join dialog, and the request goes to the guardian
// (spaceJoinGateAboveLevel → „guardian", 6.91). An unlinked 0 stays walled.
// Before, `joinFromCode` asked `isAccountUnverified()` alone, and the server
// holding the account at 0 walled the linked child too („Dafür müssen wir
// einmal dein Alter prüfen …"), against onboarding's „Haus, sobald ein
// Verwalter verknüpft ist".
//
// HOLDS:
//   W1  linked child (confirmed guardian), server level 0 → not walled, gate „guardian"
//   W2  child at 0 without a guardian → walled
//   W3  child at 0 with an UNconfirmed guardian → walled (nobody could approve)
//   W4  an adult-side account at 0 (no child, no guardian) → walled
//   W5  the wall stays everywhere else: isAccountUnverified is still true for W1
//   W6  joinFromCode asks houseJoinWalled, not isAccountUnverified
//
// Runs as:  npx tsx tests/house-join-wall-linked-child.smoke.mjs

import { code } from "./harness/source-reader.mjs";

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => { throw new Error("offline (test)"); };

const ME = "aa11bb22cc33";
const GUARDIAN = "ffeeddccbbaa";
const { noteServerAccountState, resetServerAccountState, isAccountUnverified } = await import("../src/app/lib/child-lock.ts");
const { houseJoinWalled, spaceJoinGate } = await import("../src/app/lib/space-join-guardian.ts");

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

/** A device at level 0 (guardian-set 0 = verified:false, 1714). */
function account({ child, guardians = [], confirmed }) {
  store.clear();
  resetServerAccountState();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: ME, displayName: "Prüf-K", is_child: child, guardians,
    ...(confirmed === undefined ? {} : { guardian_confirmed: confirmed }),
  }));
  store.set("aregoland_fsk", JSON.stringify({ level: 0, verified: false }));
  noteServerAccountState({ level: 0, isChild: child });
}

account({ child: true, guardians: [GUARDIAN], confirmed: true });
ok(!houseJoinWalled(), "W1 linked child at 0: past the house-join wall");
ok(spaceJoinGate() === "guardian", "W1 … and its join goes to the guardian");
ok(isAccountUnverified(), "W5 … the general wall still stands for everything else");

account({ child: true });
ok(houseJoinWalled(), "W2 child at 0 without a guardian: walled");

account({ child: true, guardians: [GUARDIAN], confirmed: false });
ok(houseJoinWalled(), "W3 child at 0 with an unconfirmed guardian: walled");

account({ child: false });
ok(houseJoinWalled(), "W4 an account at 0 without guardian or child flag: walled");

{
  const src = code("src/app/components/SpacesScreen.tsx");
  const at = src.indexOf("const joinFromCode = useCallback(");
  const body = src.slice(at, src.indexOf("}, [", at));
  ok(/if \(houseJoinWalled\(\)\)/.test(body) && !/isAccountUnverified\(\)/.test(body), "W6 joinFromCode asks houseJoinWalled");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
