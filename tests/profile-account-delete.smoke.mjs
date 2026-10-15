// 3274 (D1), since 3301 H5f — „Konto löschen" on this device.
//
// Since the one view (3301 H5e/H5f) the page is always the main identity: a
// profile is deleted on its own card, never by „Konto löschen" from inside it
// (there is no inside any more). What stays to hold:
//
//   A. `deleteAccountOnServer` hands on the server's scope; without one (a lost
//      answer, an older server) it is the account — the page is the main
//      identity.
//   B. The inside-a-profile path is gone: no `leaveDeletedProfile`, no
//      `isActiveProfileSeparated`, and App.tsx no longer branches on
//      `scope === 'profile'`.
//
// Run:  npx tsx tests/profile-account-delete.smoke.mjs

import { webcrypto } from "node:crypto";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const store = new Map();
const refuse = new Set();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuse.has(k)) {
      const err = new Error("quota");
      err.name = "QuotaExceededError";
      err.code = 22;
      throw err;
    }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = {
  localStorage: globalThis.localStorage,
  location: { reload: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;

let deleteAnswer = null;
globalThis.fetch = async (url) => {
  if (String(url) === "/account/delete" && deleteAnswer) {
    const a = deleteAnswer;
    return { ok: a.status === 200, status: a.status, json: async () => a.json };
  }
  return { ok: false, status: 500, json: async () => ({}) };
};
window.fetch = globalThis.fetch;

const { subtle } = globalThis.crypto;
async function identityFor(deviceId) {
  const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return {
    deviceId,
    displayName: deviceId,
    publicKeyJwk: await subtle.exportKey("jwk", kp.publicKey),
    privateKeyJwk: await subtle.exportKey("jwk", kp.privateKey),
    createdAt: new Date().toISOString(),
    keyMaterial: "software",
    keyType: "jwk",
  };
}
const main = await identityFor("main-device");
const sep = await identityFor("sep-device");

const profilesMod = await import("../src/app/lib/profiles.ts");
const { IDENTITY_STORAGE_KEY } = await import("../src/app/auth/identity.ts");
const { deleteAccountOnServer } = await import("../src/app/auth/account-deletion.ts");
const { readFileSync } = await import("node:fs");
void sep;

store.set("aregoland_profiles", JSON.stringify([
  { id: "main-device", name: "Persönlich", deviceId: "main-device", isSeparated: false, isHidden: false, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "sep-device", name: "Zweit", deviceId: "sep-device", isSeparated: true, isHidden: false, createdAt: "2026-01-02T00:00:00.000Z" },
]));
store.set("aregoland_active_profile_id", "main-device");
store.set(IDENTITY_STORAGE_KEY, JSON.stringify(main));

// ── A. the scope ────────────────────────────────────────────────────────────
deleteAnswer = { status: 200, json: { ok: true, deleted_count: 1 } };
let r = await deleteAccountOnServer();
ok("A no scope from the server → 'account' (the page is the main identity)", r.ok && r.scope === "account");
deleteAnswer = { status: 200, json: { ok: true, deleted_count: 3, scope: "account" } };
r = await deleteAccountOnServer();
ok("A server scope 'account' handed on", r.ok && r.scope === "account");

// ── B. the inside-a-profile path is gone ───────────────────────────────────
ok("B no leaveDeletedProfile / isActiveProfileSeparated", !("leaveDeletedProfile" in profilesMod) && !("isActiveProfileSeparated" in profilesMod));
const app = readFileSync("src/app/App.tsx", "utf8");
ok("B App.tsx does not branch on a profile scope", !/scope === 'profile'/.test(app) && !app.includes("leaveDeletedProfile"));

console.log(failed ? `\n${failed} FAILED` : "\nall green");
process.exit(failed ? 1 : 0);
