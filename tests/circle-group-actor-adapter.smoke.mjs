// 4010w — a circle group's actor proofs run on the core (card 6 6.141 part 3l
// for card 11): `group-actor-proof.ts` is the adapter and answers the asks.
// This drives the real adapter over the real core with real account keys.
//
//   1 a second device of the account builds the member proof; it names this device when checked
//   2 a received packet with it makes the proven pair, either way round
//   3 the same proof with a stranger as actor teaches nothing
//
// MUTANT (tests/mutants/tests/circle-group-actor-adapter.smoke.mjs.patch):
// card 2's member certificate check always says no → ✗ 1, ✗ 2.
//
// Lauf: npx tsx tests/circle-group-actor-adapter.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const actor = await import("../src/app/lib/group-actor-proof.ts");
const groups = await import("../src/app/lib/menschen-group-members.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
async function device(accountPub) {
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(kp.publicKeyJwk), ...kp, cert: await signData({ privateKeyJwk: kp.privateKeyJwk }, CERT_DOMAIN + canonicalPub(accountPub)) };
}
const M = await device(acct.publicKeyJwk);   // the account's device in the group
const D = await device(acct.publicKeyJwk);   // this device
const X = await device((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);
store.set("aregoland_identity", JSON.stringify({ deviceId: D.deviceId, publicKeyJwk: D.publicKeyJwk, privateKeyJwk: D.privateKeyJwk, displayName: "D", isMainDevice: true }));
store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
store.set("aregoland_account_key_cert", JSON.stringify({ pub: canonicalPub(acct.publicKeyJwk), sig: D.cert }));
store.set("aregoland_account_devices", JSON.stringify({
  [D.deviceId]: { deviceId: D.deviceId, publicKeyJwk: D.publicKeyJwk, isMain: true, updatedAt: "2026-08-01T00:00:00.000Z", accountKeyCert: D.cert },
  [M.deviceId]: { deviceId: M.deviceId, publicKeyJwk: M.publicKeyJwk, isMain: false, updatedAt: "2026-08-01T00:00:00.000Z", accountKeyCert: M.cert },
}));
const G = "group-" + "1".repeat(24);
groups.saveGroupMembers(G, [{ deviceId: M.deviceId, displayName: "M", role: "member" }, { deviceId: X.deviceId, displayName: "X", role: "member" }]);

const proof = await actor.buildGroupActorProof(G);
ok(!!proof && proof.memberId === M.deviceId && await actor.verifyGroupActorProof(proof) === D.deviceId, "1: the member proof is built and names this device", JSON.stringify(proof?.memberId));

actor.clearProvenKinship();
await actor.absorbGroupActorProof(JSON.stringify({ type: "group_message", _ka: proof }));
ok(actor.isProvenKinship(M.deviceId, D.deviceId) && actor.isProvenKinship(D.deviceId, M.deviceId), "2: a received packet makes the proven pair, either way round", JSON.stringify(actor.provenKinshipPairs()));

actor.clearProvenKinship();
if (proof) await actor.absorbGroupActorProof(JSON.stringify({ _ka: { ...proof, actorIdentityPublicKeyJwk: X.publicKeyJwk, actorAccountKeyCert: X.cert } }));
ok(actor.provenKinshipPairs().length === 0, "3: a stranger as actor teaches nothing");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
