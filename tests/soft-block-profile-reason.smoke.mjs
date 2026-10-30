// SOFT-BLOCK REASON UNDER A HOUSE PROFILE (4007v, 6:P65) — a member who joined
// a house under a house profile (3301, the default) reads the block's reason:
// the sealed reason opens with the key of the identity that asked, not only
// with the page's main identity (that left every such reason blank).
//
// Runs as:  npx tsx tests/soft-block-profile-reason.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = 0;
const check = (name, ok, detail) => {
  if (ok) console.log(`  ok  ${name}`);
  else { failed++; console.log(`  RED ${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`); }
};

const { encryptStringForRecipient } = await import("../src/app/lib/cross-owner-crypto.ts");
const { listSoftBlocks } = await import("../src/app/lib/soft-blocks.ts");

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const PROFILE = "house-profile-4007v";
const profile = { deviceId: PROFILE, publicKeyJwk, privateKeyJwk };
const sealed = await encryptStringForRecipient(PROFILE, publicKeyJwk, "Prüf-Grund 3398");

globalThis.fetch = async () => new Response(JSON.stringify({
  blocks: [{ id: "b1", device_id: PROFILE, scope: "space-post", scope_target: "s1", reason: "", reason_sealed: sealed, set_by: "founder", set_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), status: "active" }],
  suggestion: { stage: 1, days: 1, count30: 0, count90: 0 },
}), { status: 200, headers: { "content-type": "application/json" } });

const auth = { callerId: PROFILE, signingKey: { privateKeyJwk }, publicKeyJwk };
const withProfile = await listSoftBlocks(PROFILE, auth, { opener: profile });
check("the profile that asked reads the reason", withProfile.blocks[0]?.reason === "Prüf-Grund 3398", withProfile.blocks[0]?.reason);
const without = await listSoftBlocks(PROFILE, auth);
check("without the asking identity the main one cannot open it", without.blocks[0]?.reason === "", without.blocks[0]?.reason);
const foreign = await listSoftBlocks(PROFILE, auth, { opener: { deviceId: "someone-else", privateKeyJwk } });
check("an opener for another id is not used", foreign.blocks[0]?.reason === "", foreign.blocks[0]?.reason);

if (failed) { console.log(`${failed} red`); process.exit(1); }
console.log("all green");
