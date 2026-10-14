// 3274 (D1) — „Konto löschen" inside a separated profile deletes only that
// profile, on the server AND on this device.
//
// The server answers `/account/delete` from a separated profile with
// `scope: 'profile'` and deletes only that row. The device then must not wipe
// itself as for a whole account (that took the main profile's keys off it) but
// fall back to another profile lying here — the main one first.
//
//   A. `deleteAccountOnServer` hands on the server's scope; without one (a lost
//      answer, an older server) the profile list decides.
//   B. `leaveDeletedProfile` from the separated profile: the main profile is
//      active and whole again, the deleted profile's stand and entry are gone.
//   C. No other profile on the device → `"alone"`, nothing touched (the caller
//      wipes as before).
//   D. A switch that does not land (storage full) throws and leaves every
//      profile as it was.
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

const {
  listProfiles, getActiveProfileId, switchProfile, isActiveProfileSeparated,
  leaveDeletedProfile, PROFILE_STORAGE_FULL,
} = await import("../src/app/lib/profiles.ts");
const { IDENTITY_STORAGE_KEY } = await import("../src/app/auth/identity.ts");
const { deleteAccountOnServer } = await import("../src/app/auth/account-deletion.ts");

/** Main profile put away, the separated profile active — as after switching into it. */
function seedInsideSeparated({ withMain = true } = {}) {
  store.clear();
  refuse.clear();
  const profiles = [
    { id: "sep-device", name: "Zweit", deviceId: "sep-device", isSeparated: true, isHidden: false, createdAt: "2026-01-02T00:00:00.000Z" },
  ];
  if (withMain) {
    profiles.unshift({ id: "main-device", name: "Persönlich", deviceId: "main-device", isSeparated: false, isHidden: false, createdAt: "2026-01-01T00:00:00.000Z" });
    store.set("__p_main-device__aregoland_identity", JSON.stringify(main));
    store.set("__p_main-device__aregoland_chats", "[\"main chat\"]");
  }
  store.set("aregoland_profiles", JSON.stringify(profiles));
  store.set("aregoland_active_profile_id", "sep-device");
  store.set(IDENTITY_STORAGE_KEY, JSON.stringify(sep));
  store.set("aregoland_chats", "[\"sep chat\"]");
}

// ── A. the scope ────────────────────────────────────────────────────────────
seedInsideSeparated();
ok("A inside the separated profile", isActiveProfileSeparated() === true);
deleteAnswer = { status: 200, json: { ok: true, deleted_count: 1, scope: "profile" } };
let r = await deleteAccountOnServer();
ok("A server scope 'profile' handed on", r.ok && r.scope === "profile");
deleteAnswer = { status: 200, json: { ok: true, deleted_count: 1 } };
r = await deleteAccountOnServer();
ok("A no scope from the server → the list decides ('profile')", r.ok && r.scope === "profile");
switchProfile("main-device");
ok("A in the main profile", isActiveProfileSeparated() === false);
r = await deleteAccountOnServer();
ok("A no scope in the main profile → 'account'", r.ok && r.scope === "account");
deleteAnswer = { status: 200, json: { ok: true, deleted_count: 3, scope: "account" } };
r = await deleteAccountOnServer();
ok("A server scope 'account' handed on", r.ok && r.scope === "account");

// ── B. back to the main profile ─────────────────────────────────────────────
seedInsideSeparated();
const left = leaveDeletedProfile();
ok("B switched", left === "switched");
ok("B main profile active", getActiveProfileId() === "main-device");
ok("B main identity in the namespace", JSON.parse(store.get(IDENTITY_STORAGE_KEY) ?? "{}").deviceId === "main-device");
ok("B main data back", store.get("aregoland_chats") === "[\"main chat\"]");
ok("B deleted profile's stand gone", ![...store.keys()].some((k) => k.startsWith("__p_sep-device__")));
ok("B no main snapshot left behind", ![...store.keys()].some((k) => k.startsWith("__p_main-device__")));
ok("B list without the deleted profile", listProfiles().map((p) => p.id).join() === "main-device");

// ── C. alone on the device ──────────────────────────────────────────────────
seedInsideSeparated({ withMain: false });
const before = JSON.stringify([...store.entries()]);
ok("C no other profile → alone", leaveDeletedProfile() === "alone");
ok("C nothing touched", JSON.stringify([...store.entries()]) === before);

// ── D. storage full ─────────────────────────────────────────────────────────
seedInsideSeparated();
refuse.add("aregoland_chats"); // the main profile's chats do not fit back in
let threw = null;
try { leaveDeletedProfile(); } catch (e) { threw = e?.message; }
ok("D throws storage full", threw === PROFILE_STORAGE_FULL);
ok("D separated profile still active and whole", getActiveProfileId() === "sep-device"
  && JSON.parse(store.get(IDENTITY_STORAGE_KEY) ?? "{}").deviceId === "sep-device");
ok("D main snapshot whole", store.get("__p_main-device__aregoland_chats") === "[\"main chat\"]"
  && !!store.get("__p_main-device__aregoland_identity"));
ok("D both list entries stay", listProfiles().length === 2);

console.log(failed ? `\n${failed} FAILED` : "\nall green");
process.exit(failed ? 1 : 0);
