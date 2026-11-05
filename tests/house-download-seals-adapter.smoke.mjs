// 4015b — the download area's signatures run on the core (card 6 part 8b):
// `space-download-signature.ts` is an adapter. This drives the real adapter
// over the real core with real keys.
//
//   1 the founder seals an entry; the seal holds for exactly that file
//   2 a changed name, content or house breaks it
//   3 the founder grants an account; a swapped wrapped key or account breaks it
//   4 an entitlement past its expiry opens nothing
//   5 who may sign: the founder yes, a stranger no
//   6 the account key's canonical form and id
//
// MUTANT (tests/mutants/tests/house-download-seals-adapter.smoke.mjs.patch):
// the adapter hands the core no expected record → ✗ 2.
//
// Lauf: npx tsx tests/house-download-seals-adapter.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const sig = await import("../src/app/lib/space-download-signature.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const other = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const F = await deriveDeviceIdFromJwk(id.publicKeyJwk);
ls.set("aregoland_identity", JSON.stringify({ deviceId: F, publicKeyJwk: id.publicKeyJwk, privateKeyJwk: id.privateKeyJwk, keyType: "jwk", displayName: "F", createdAt: "2026-01-01T00:00:00.000Z" }));
ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
ok(!!(await ensureAccountKeyCert({ allowTouch: false })), "0 this device has its account key certificate");

const S = "space-smoke-downloads";
const HASH = "ab".repeat(32);
const exp = { spaceId: S, founderId: F };

// 1
const seal = await sig.createSpaceDownloadSeal({ spaceId: S, entryId: "dl-1", contentHash: HASH, sizeBytes: 10, fileName: "Plan.pdf", version: "1", access: "open", founderId: F, allowTouch: false });
ok(seal && seal.founder_id === F && typeof seal.account_signature === "string", "1 the founder seals an entry", JSON.stringify(seal)?.slice(0, 200));
ok(await sig.verifySpaceDownloadSeal(seal, { ...exp, entryId: "dl-1", contentHash: HASH, sizeBytes: 10, fileName: "Plan.pdf", version: "1", access: "open" }), "1 it holds for exactly that file");
// 2
ok(!(await sig.verifySpaceDownloadSeal(seal, { ...exp, fileName: "Plan.pdf.exe" })), "2 another name breaks it");
ok(!(await sig.verifySpaceDownloadSeal({ ...seal, content_hash: "cd".repeat(32) }, exp)), "2 another content breaks it");
ok(!(await sig.verifySpaceDownloadSeal(seal, { ...exp, spaceId: "space-other" })), "2 another house breaks it");
// 3
const accountId = await sig.accountIdFromAccountKey(other.publicKeyJwk);
const ent = await sig.createSpaceDownloadEntitlement({ spaceId: S, entryId: "dl-1", accountId, accountPublicKeyJwk: other.publicKeyJwk, keyId: "k1", wrappedKey: "d3JhcHBlZA==", founderId: F });
ok(ent && ent.account_id === accountId, "3 the founder grants an account", JSON.stringify(ent)?.slice(0, 200));
ok(await sig.verifySpaceDownloadEntitlement(ent, { ...exp, accountId }), "3 the entitlement holds");
ok(!(await sig.verifySpaceDownloadEntitlement({ ...ent, wrapped_key: "b3du" }, exp)), "3 a swapped wrapped key breaks it");
ok(!(await sig.verifySpaceDownloadEntitlement({ ...ent, account_public_key_jwk: acct.publicKeyJwk }, exp)), "3 a swapped account key breaks it");
ok(await sig.createSpaceDownloadEntitlement({ spaceId: S, entryId: "dl-1", accountId: F, accountPublicKeyJwk: other.publicKeyJwk, keyId: "k1", wrappedKey: "d3JhcHBlZA==", founderId: F }) === null, "3 an id of another key is never granted");
// 4
const timed = await sig.createSpaceDownloadEntitlement({ spaceId: S, entryId: "dl-1", accountId, accountPublicKeyJwk: other.publicKeyJwk, keyId: "k1", wrappedKey: "d3JhcHBlZA==", founderId: F, expiresAt: new Date(Date.now() + 60_000).toISOString() });
ok(await sig.verifySpaceDownloadEntitlement(timed, exp), "4 within its time it opens");
ok(!(await sig.verifySpaceDownloadEntitlement(timed, { ...exp, now: Date.now() + 120_000 })), "4 past its expiry it opens nothing");
// 5
const mine = await sig.resolveSpaceDownloadSigner({ spaceId: S, founderId: F, roleDelegations: [], myDeviceId: F });
const stranger = await sig.resolveSpaceDownloadSigner({ spaceId: S, founderId: F, roleDelegations: [], myDeviceId: "999999999999999999999999" });
ok(mine.allowed === true && mine.delegation === null && stranger.allowed === false, "5 the founder may sign, a stranger not", JSON.stringify({ mine, stranger }));
// 6
const pub = sig.canonicalAccountPub({ ...other.publicKeyJwk, ext: true });
ok(pub === JSON.stringify({ kty: other.publicKeyJwk.kty, crv: other.publicKeyJwk.crv, x: other.publicKeyJwk.x, y: other.publicKeyJwk.y }) && sig.canonicalAccountPub(null) === "", "6 the canonical account key");
ok(accountId === (await deriveDeviceIdFromJwk(other.publicKeyJwk)) && (await sig.accountIdFromAccountKey({ kty: "EC" })) === "", "6 the account id is the key's fingerprint");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
