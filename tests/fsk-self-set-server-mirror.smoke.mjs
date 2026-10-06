// Smoke test: a self-chosen level counts at once, without a reload
// (src/app/lib/fsk-actions.ts `setOwnFskLevel` → `noteServerAccountState`, 2958hc).
//
// A fresh account's start-up `/whoami` says 0. The person then picks „Ab 18" and
// the server agrees — but the mirror of the server's answer stayed on 0 for the
// session, so the hard wall (`isAccountUnverified`) and the effective level held
// the account at 0 until a reload: „Kontakt hinzufügen" showed the age wall.
//
// Runs as:  npx tsx tests/fsk-self-set-server-mirror.smoke.mjs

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
globalThis.window = globalThis.window ?? { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
globalThis.CustomEvent = globalThis.CustomEvent ?? class extends Event { constructor(t, i) { super(t); this.detail = i?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { noteServerAccountState, isAccountUnverified, loadFskLevel, resetServerAccountState } = await import("../src/app/lib/child-lock.ts");
const { setOwnFskLevel } = await import("../src/app/lib/fsk-actions.ts");

let failed = 0;
const check = (label, cond) => { if (cond) console.log(`  ok  ${label}`); else { failed++; console.error(`  FAIL ${label}`); } };

const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const identity = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, keyType: "jwk", displayName: "", createdAt: "" };

resetServerAccountState();
// The start-up /whoami of a fresh account.
noteServerAccountState({ level: 0 });
check("before the choice: the wall stands", isAccountUnverified() === true);

globalThis.fetch = async () => new Response("{}", { status: 200 });
const res = await setOwnFskLevel(identity, 18);
check("the server agreed", res.ok === true);
check("after the choice: no wall, without a reload", isAccountUnverified() === false);
check("the effective level is the chosen one", loadFskLevel() === 18);

// A refusal changes nothing.
noteServerAccountState({ level: 0 });
globalThis.fetch = async () => new Response(JSON.stringify({ error: "guardian_sets_fsk" }), { status: 403 });
const refused = await setOwnFskLevel(identity, 18);
check("a refused choice keeps the server's 0", refused.ok === false && isAccountUnverified() === true);

if (failed) { console.error(`fsk-self-set-server-mirror: ${failed} failed`); process.exit(1); }
console.log("fsk-self-set-server-mirror: all ok");
