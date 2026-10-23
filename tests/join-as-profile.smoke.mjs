// 3510hb — a join under a house profile names the profile, never the page.
//
//   1. `ownAlIdAs`: the page's device → the page's AL-ID; a profile's device →
//      the profile's own AL-ID; a profile without one yet → none (never the
//      page's, that would tell the Haus who the profile is).
//   2. `joinSealedContent` (what the founder and the house's node open): asked
//      as the profile, it carries the profile's nickname and AL-ID.
//
// Runs as:  npx tsx tests/join-as-profile.smoke.mjs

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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { AL_ID_KEY } = await import("../src/app/auth/identity.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const helpers = await import("../src/app/lib/app-helpers.ts");
const { joinSealedContent } = await import("../src/app/lib/spaces-api.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(), P = await makeKeys(), Q = await makeKeys();
// The page has no name of its own (Prüf-E on dev), only its AL-ID.
ls.set("aregoland_identity", JSON.stringify({ deviceId: K.deviceId, displayName: "", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: "2026-10-23T00:00:00Z" }));
ls.set(AL_ID_KEY, "AL-SEITE");
for (const [id, k, alId, nickname] of [["profile-P", P, "AL-PROFIL", "Pruef-E"], ["profile-Q", Q, null, "Quinn"]]) {
  keysStore.writeIdentityKeys({ identityId: id, deviceId: k.deviceId, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, eudiHash: "h", profileRoot: k.deviceId, accountSecret: null });
  registry.putIdentity({ id, deviceIds: [k.deviceId], alId, nickname, avatar: null, createdAt: "2026-10-23T00:00:00Z", hidden: false });
}

// ── 1. ───────────────────────────────────────────────────────────────────────
ok(helpers.ownAlIdAs(K.deviceId) === "AL-SEITE", "1. the page's device → the page's AL-ID");
ok(helpers.ownAlIdAs(P.deviceId) === "AL-PROFIL", "1. a profile's device → its own AL-ID");
ok(helpers.ownAlIdAs(Q.deviceId) === null, "1. a profile without an AL-ID yet → none, never the page's");

// ── 2. ───────────────────────────────────────────────────────────────────────
const asP = joinSealedContent({ user_name: helpers.ownShareableNameAs(P.deviceId), name_kind: "displayName", user_id: P.deviceId });
ok(asP?.displayName === "Pruef-E" && asP?.al_id === "AL-PROFIL", `2. asked as the profile: its nickname and AL-ID (${JSON.stringify(asP)})`);
const asQ = joinSealedContent({ user_name: helpers.ownShareableNameAs(Q.deviceId), name_kind: "displayName", user_id: Q.deviceId });
ok(asQ?.displayName === "Quinn" && !("al_id" in (asQ ?? {})), `2. a profile without an AL-ID seals none (${JSON.stringify(asQ)})`);
const asPage = joinSealedContent({ user_name: "", name_kind: "none", user_id: K.deviceId });
ok(asPage?.al_id === "AL-SEITE" && !asPage?.displayName, "2. asked as the page without a name: the page's AL-ID only");

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
