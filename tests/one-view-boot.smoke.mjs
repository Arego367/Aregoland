// 3301 (H5e) — the start into the ONE view.
//
//   1. A device that was left inside a separated profile (from before H5)
//      starts: the main identity's namespace comes back (`'switched'`, the app
//      reloads), the profile's namespace now lies in its stand, and the
//      profile's keys and record are in the identity stores.
//   2. After the pots stand, every stand is merged: the profile that was
//      active and a second, put-away profile — their contacts become the
//      identity's, their own data join the page's; the stands are empty.
//   3. Nothing lost: the page's own data stand as before.
//   4. A second start changes nothing: no switch, nothing to merge.
//   5. The boot picker is gone from App.tsx; the merge runs after every pot.
//   6. A listed main whose stand is not on this device is no target: the
//      device stays inside the profile instead of booting empty (3347f).
//
// Runs as:  npx tsx tests/one-view-boot.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(), P = await makeKeys(), Q = await makeKeys(), X = await makeKeys(), Y = await makeKeys();
const T0 = "2026-10-01T00:00:00.000Z";
const ident = (k, name) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, keyType: "jwk", createdAt: T0 });

// The device is INSIDE profile P: its namespace is live; the main K and the
// profile Q lie in stands.
ls.set("aregoland_profiles", JSON.stringify([
  { id: K.deviceId, name: "Persönlich", deviceId: K.deviceId, isSeparated: false, isHidden: false, createdAt: T0 },
  { id: P.deviceId, name: "Schach", deviceId: P.deviceId, isSeparated: true, isHidden: false, createdAt: T0 },
  { id: Q.deviceId, name: "Chor", deviceId: Q.deviceId, isSeparated: true, isHidden: false, createdAt: T0 },
]));
ls.set("aregoland_active_profile_id", P.deviceId);
ls.set("aregoland_identity", ident(P, "Pia"));
ls.set("aregoland_eudi_hash", "hash-1");
ls.set("aregoland_contacts", JSON.stringify([{ deviceId: X.deviceId, displayName: "Xaver", publicKeyJwk: X.publicKeyJwk, addedAt: T0 }]));
ls.set("aregoland_recipes", JSON.stringify([{ id: "r-p", name: "Pias Kuchen", updatedAt: T0 }]));
const SK = (id, k, v) => ls.set(`__p_${id}__${k}`, typeof v === "string" ? v : JSON.stringify(v));
SK(K.deviceId, "aregoland_identity", ident(K, "Anna"));
SK(K.deviceId, "aregoland_eudi_hash", "hash-1");
SK(K.deviceId, "aregoland_contacts", [{ deviceId: Y.deviceId, displayName: "Yara", publicKeyJwk: Y.publicKeyJwk, addedAt: T0 }]);
SK(K.deviceId, "aregoland_recipes", [{ id: "r-k", name: "Annas Suppe", updatedAt: T0 }]);
SK(Q.deviceId, "aregoland_identity", ident(Q, "Quinn"));
SK(Q.deviceId, "aregoland_eudi_hash", "hash-1");
SK(Q.deviceId, "aregoland_contacts", [{ deviceId: Y.deviceId, displayName: "Yara (Chor)", publicKeyJwk: Y.publicKeyJwk, addedAt: T0 }]);
SK(Q.deviceId, "aregoland_diary_entries", [{ id: "d-q", date: "2026-10-01", text: "Probe", mood: null, updatedAt: T0, createdAt: T0 }]);

const oneView = await import("../src/app/lib/identities/one-view.ts");
const profiles = await import("../src/app/lib/profiles.ts");
const keys = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");

// ── 1. ───────────────────────────────────────────────────────────────────────
ok(await oneView.returnToMainNamespace() === "switched", "1: started inside a profile, the main namespace comes back");
ok(JSON.parse(ls.get("aregoland_identity")).deviceId === K.deviceId && profiles.getActiveProfileId() === K.deviceId, "1: the page is the main identity");
ok(ls.has(`__p_${P.deviceId}__aregoland_identity`) && !ls.has(`__p_${K.deviceId}__aregoland_identity`), "1: the profile's namespace lies in its stand");
ok(keys.readIdentityKeys(P.deviceId)?.deviceId === P.deviceId && registry.getIdentity(P.deviceId)?.nickname === "Pia", "1: the profile's keys and record are in the identity stores");

// ── 2. ───────────────────────────────────────────────────────────────────────
const engine = await import("../src/app/lib/sync-engine.ts");
(await import("../src/app/lib/recipes.ts")).initRecipesSync();
await (await import("../src/app/lib/core/app-core.ts")).whenCards(); // 3642y: card 12 lives in the cards module
(await import("../src/app/lib/diary.ts")).initDiarySync();
engine.initSyncEngine();
const report = await oneView.mergeProfileStandsIntoOneView();
ok(report.merged.sort().join() === [P.deviceId, Q.deviceId].sort().join() && report.waiting.length === 0, "2: both profile stands are merged");
const { listIdentityContacts } = await import("../src/app/lib/identities/identity-contacts.ts");
ok(listIdentityContacts(P.deviceId).some((c) => c.deviceId === X.deviceId) && listIdentityContacts(Q.deviceId).some((c) => c.displayName === "Yara (Chor)"),
  "2: their contacts became the identities' contacts");
const recipes = JSON.parse(ls.get("aregoland_recipes")).map((r) => r.id).sort().join();
ok(recipes === "r-k,r-p" && JSON.parse(ls.get("aregoland_diary_entries")).some((d) => d.id === "d-q"), "2: their own data joined the page's");
// 3347f: strict — the check before passed whenever the identity key alone was gone.
ok(profiles.listProfileStandIds().length === 0 && ![...ls.keys()].some((k) => k.startsWith("__p_")),
  "2: no stand is left (no `__p_` key at all)");

// ── 3. ───────────────────────────────────────────────────────────────────────
ok(JSON.parse(ls.get("aregoland_contacts")).map((c) => c.displayName).join() === "Yara", "3: the page's contacts stand as before");

// ── 4. ───────────────────────────────────────────────────────────────────────
const snap = JSON.stringify([...ls.entries()].filter(([k]) => !k.startsWith("aregoland_sync")).sort());
ok(await oneView.returnToMainNamespace() === "stay", "4: a second start does not switch");
const again = await oneView.mergeProfileStandsIntoOneView();
ok(again.merged.length === 0 && again.waiting.length === 0
  && JSON.stringify([...ls.entries()].filter(([k]) => !k.startsWith("aregoland_sync")).sort()) === snap, "4: and changes nothing");

// ── 6. (3347f) ─────────────────────────────────────────────────────────────
// Inside a profile again, the listed main's stand is NOT on this device: the
// move would restore an empty namespace and the device would boot as a fresh
// account. It stays inside the profile instead.
{
  const M = await makeKeys(), R = await makeKeys();
  ls.set("aregoland_profiles", JSON.stringify([
    { id: M.deviceId, name: "Persönlich", deviceId: M.deviceId, isSeparated: false, isHidden: false, createdAt: T0 },
    { id: R.deviceId, name: "Lauf", deviceId: R.deviceId, isSeparated: true, isHidden: false, createdAt: T0 },
  ]));
  ls.set("aregoland_active_profile_id", R.deviceId);
  ls.set("aregoland_identity", ident(R, "Rita"));
  ok(await oneView.returnToMainNamespace() === "stay", "6: a listed main without its stand here: no switch");
  ok(JSON.parse(ls.get("aregoland_identity") ?? "{}").deviceId === R.deviceId && profiles.getActiveProfileId() === R.deviceId,
    "6: the page stays the profile (not an empty namespace)");
  ok(!ls.has(`__p_${R.deviceId}__aregoland_identity`), "6: nothing was put away");
}

// ── 5. ───────────────────────────────────────────────────────────────────────
const app = readFileSync("src/app/App.tsx", "utf8");
ok(!app.includes("ProfilePickerModal") && !app.includes("setProfilePicker") && /await returnToMainNamespace\(\) === 'switched'/.test(app), "5: the boot picker is gone, the start returns to the main namespace");
const bg = readFileSync("src/app/components/BackgroundPiece.tsx", "utf8");
ok(bg.indexOf("mergeProfileStandsIntoOneView") > bg.indexOf("runInit(() => initSyncEngine())"), "5: the merge runs after the engine and the pots");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
