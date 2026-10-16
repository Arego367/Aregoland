// 3301 (H5f) — profiles without a switch.
//
//   1. Creating a profile makes a further identity IN PLACE: its keys, its
//      registry record (nickname, the AL-ID the server gave) and its list
//      entry — and not one key of the page moves or changes; no stand.
//   2. A refused write takes everything back, the server row too.
//   3. Deleting it: the server row first, then its keys, record and entry —
//      the page untouched.
//   4. No switch in the screens: the profile cards (Mein Profil, U1) have no
//      „Wechseln", the picker is gone, the removed texts are gone in all 27
//      languages.
//
// Runs as:  npx tsx tests/profile-in-place.smoke.mjs

import { readFileSync, readdirSync, existsSync } from "node:fs";

const ls = new Map();
const refuse = new Set();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => {
    if ([...refuse].some((p) => k.startsWith(p))) { const e = new Error("quota"); e.name = "QuotaExceededError"; e.code = 22; throw e; }
    ls.set(k, String(v));
  },
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost", reload() {} };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
  if (String(url).endsWith("/identity/separate")) {
    const body = init?.body ? JSON.parse(init.body) : {};
    return { ok: true, status: 200, json: async () => (body.action === "create" ? { ok: true, al_id: "AL-PIA-0007" } : { ok: true }) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const main = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Anna", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-01T00:00:00Z", keyType: "jwk" };
ls.set("aregoland_identity", JSON.stringify(main));
ls.set("aregoland_eudi_hash", "hash-1");
ls.set("aregoland_contacts", JSON.stringify([{ deviceId: "AC-X", displayName: "Xaver" }]));
ls.set("aregoland_chats", JSON.stringify([{ id: "AC-X", name: "Xaver" }]));

const profiles = await import("../src/app/lib/profiles.ts");
const keys = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
profiles.ensureProfilesInitialized(main.deviceId);
const pageKeys = () => JSON.stringify([...ls.entries()].filter(([k]) => !k.startsWith("aregoland_identity_keys_") && k !== "aregoland_identities"
  && k !== "aregoland_profiles" && !k.startsWith("aregoland_sync")).sort());
const before = pageKeys();

// ── 1. ───────────────────────────────────────────────────────────────────────
const p = await profiles.createSeparatedProfile("Pia", "hash-1", main);
ok(keys.readIdentityKeys(p.id)?.deviceId === p.deviceId && keys.readIdentityKeys(p.id)?.profileRoot === p.id, "1: its keys lie in the identity store");
const rec = registry.getIdentity(p.id);
ok(rec?.nickname === "Pia" && rec.alId === "AL-PIA-0007" && rec.hidden === false, "1: its record carries its nickname and the AL-ID the server gave");
ok(profiles.listProfiles().some((m) => m.id === p.id && m.isSeparated), "1: it stands in the profile list");
ok(pageKeys() === before && profiles.getActiveProfileId() === main.deviceId, "1: not one key of the page moved or changed; the page stays the main identity");
ok(![...ls.keys()].some((k) => k.startsWith("__p_")), "1: no stand");

// ── 2. ───────────────────────────────────────────────────────────────────────
calls.length = 0;
refuse.add("aregoland_profiles");
let threw = null;
try { await profiles.createSeparatedProfile("Quinn", "hash-1", main); } catch (e) { threw = e?.message; }
refuse.clear();
const created = calls.find((c) => c.body?.action === "create")?.body?.new_device_id;
ok(threw === profiles.PROFILE_STORAGE_FULL, "2: a refused write is said");
ok(!!created && !registry.getIdentity(created) && !keys.readIdentityKeys(created) && calls.some((c) => c.url.endsWith("/identity/unlink")),
  "2: everything goes back — record, keys and the server row");

// ── 3. ───────────────────────────────────────────────────────────────────────
await profiles.deleteProfile(p.id, "hash-1", main);
ok(!keys.readIdentityKeys(p.id) && !registry.getIdentity(p.id) && !profiles.listProfiles().some((m) => m.id === p.id), "3: deleting takes its keys, record and entry");
ok(pageKeys() === before, "3: the page untouched");

// ── 4. ───────────────────────────────────────────────────────────────────────
const tab = readFileSync("src/app/components/profile/OwnProfilesSection.tsx", "utf8");
ok(!tab.includes("switchProfile") && !tab.includes("profilesActionSwitch") && !tab.includes("window.location.reload()"), "4: the profile cards have no switch and no reload");
ok(!existsSync("src/app/components/ProfilePickerModal.tsx"), "4: the picker is gone");
const gone = ["profilesActionSwitch", "profilesActionSwitchSub", "profilesSwitchLabel", "profilesSwitchAria", "profilesErrSwitch",
  "resetProfileHint", "resetConfirmTitleProfile", "resetConfirmDescProfile", "resetConfirmFinalDescProfile", "resetConfirmFinalBtnProfile"];
const locales = readdirSync("src/i18n/locales").filter((f) => f.endsWith(".json"));
ok(locales.length === 27 && locales.every((f) => { const d = JSON.parse(readFileSync(`src/i18n/locales/${f}`, "utf8")); return gone.every((k) => !(k in (d.settings ?? {}))); }),
  "4: the removed texts are gone in all 27 languages");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
