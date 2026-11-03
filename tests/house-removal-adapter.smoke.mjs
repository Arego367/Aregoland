// 4011c — removing a member from a house runs on the core (card 6 6.141 part
// 4c): `space-removal.ts` and `space-removal-sync.ts` are the adapters. This
// drives the real adapters over the real core with real keys.
//
//   1 the founder issues a removal; the removed member's id is in its signed sentence
//   2 another member's device takes it in: remembered, in the book
//   3 the removed member's device takes it in: purged — the house is gone from it
//
// MUTANT (tests/mutants/tests/house-removal-adapter.smoke.mjs.patch):
// the adapter does not purge on „purged" → ✗ 3.
//
// Lauf: npx tsx tests/house-removal-adapter.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createSpaceRemoval, spaceRemovalCanonical } = await import("../src/app/lib/space-removal.ts");
const { applyIncomingSpaceRemoval, getSpaceRemoval } = await import("../src/app/lib/space-removal-sync.ts");
const { loadSpaces } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk };
}
async function actAs(p) {
  store.set("aregoland_identity", JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: "jwk", displayName: "T", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("no cert");
}
const F = await person(), M = await person(), K = await person();
const SPACE = "space-4011c";
const seed = () => store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, name: "Haus", founderId: F.deviceId, members: [
  { deviceId: F.deviceId, displayName: "F", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: M.deviceId, displayName: "M", role: "member", roles: ["member"], joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: K.deviceId, displayName: "K", role: "member", roles: ["member"], joinedAt: "2026-01-01T00:00:00.000Z" },
] }]));

await actAs(F);
seed();
const removal = await createSpaceRemoval({ spaceId: SPACE, removedDeviceId: K.deviceId, founderId: F.deviceId, allowTouch: false });
ok(!!removal && removal.remover_id === F.deviceId && spaceRemovalCanonical(removal).includes(`|${K.deviceId}|`), "1: the founder issues a removal", JSON.stringify(removal?.removed_device_id));

await actAs(M);
store.delete("aregoland_space_removal_proofs");
const other = await applyIncomingSpaceRemoval({ kind: "space-removal", space_id: SPACE, removal }, SPACE, M.deviceId, F.deviceId);
ok(other === "remembered" && getSpaceRemoval(SPACE, K.deviceId)?.account_signature === removal.account_signature, "2: another member remembers it", other);

await actAs(K);
seed();
const mine = await applyIncomingSpaceRemoval({ kind: "space-removal", space_id: SPACE, removal }, SPACE, K.deviceId, F.deviceId);
ok(mine === "purged" && !loadSpaces().some((s) => s.id === SPACE), "3: the removed member's device purges the house", JSON.stringify({ mine, left: loadSpaces().map((s) => s.id) }));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
