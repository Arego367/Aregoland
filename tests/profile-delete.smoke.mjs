// „Profildaten löschen" (Wolke → Daten löschen) — what the row deletes.
//
// HOLDS:
//   P1  the stored profile is gone and the withdrawal for the contacts is set
//   P2  the name in the identity is gone too — the profile form falls back to
//       it, so it would still show the first name after the deletion
//   P3  a nameless account's placeholder (device fingerprint) stays untouched
//   P4  the rest of the identity stays (account and AL-ID remain)
//
// Runs as:  npx tsx tests/profile-delete.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.fetch = async () => { throw new Error("offline"); };

const { deleteOwnProfileData } = await import("../src/app/lib/own-profile-sync.ts");
const { isMyProfileDeleted } = await import("../src/app/lib/shared-contact-profiles.ts");

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log("✓ " + label); }
  else { failed++; console.log("✗ " + label); }
}

const ID = "aregoland_identity";
const PROFILE = "aregoland_profile";
const FINGERPRINT = "0123456789abcdef01234567";

{
  store.clear();
  store.set(ID, JSON.stringify({ deviceId: FINGERPRINT, displayName: "Bruno Beispiel", alId: "bruno" }));
  store.set(PROFILE, JSON.stringify({ firstName: "Bruno", lastName: "Beispiel" }));
  let signals = 0;
  addEventListener("aregoland-profile-updated", () => { signals++; });
  deleteOwnProfileData();
  ok(!store.has(PROFILE), "P1 stored profile gone");
  ok(isMyProfileDeleted(), "P1 … withdrawal for the contacts set");
  ok(signals === 1, "P1 … profile-updated fired once (sends the withdrawal)");
  const id = JSON.parse(store.get(ID));
  ok(id.displayName === "", "P2 name in the identity gone");
  ok(id.deviceId === FINGERPRINT && id.alId === "bruno", "P4 account and AL-ID stay");
}

{
  store.clear();
  store.set(ID, JSON.stringify({ deviceId: FINGERPRINT, displayName: FINGERPRINT }));
  deleteOwnProfileData();
  ok(JSON.parse(store.get(ID)).displayName === FINGERPRINT, "P3 fingerprint placeholder untouched");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
