// 4016a — the Wünsche write proof and the house's moderation rules run on the
// core (card 6 part 9a): `space-wishes-signature.ts` and
// `space-wishes-rules.ts` are adapters. This drives the real adapters over the
// real core with real keys.
//
//   1 a member signs a wish; the check answers the record's own proof
//   2 a changed text, another house or another kind breaks it
//   3 a house node's proof holds with its key, not with another's
//   4 a record dated six minutes ahead is refused
//   5 the defaults are valid rules; a falling ladder and a twin category are not
//   6 points, lock days and the ban suggestion for a total
//
// MUTANT (tests/mutants/tests/house-wish-proofs-adapter.smoke.mjs.patch):
// the adapter answers a holding check with the record instead of its proof → ✗ 1.
//
// Lauf: npx tsx tests/house-wish-proofs-adapter.smoke.mjs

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
const sig = await import("../src/app/lib/space-wishes-signature.ts");
const rules = await import("../src/app/lib/space-wishes-rules.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const node = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const other = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const A = await deriveDeviceIdFromJwk(id.publicKeyJwk);
ls.set("aregoland_identity", JSON.stringify({ deviceId: A, publicKeyJwk: id.publicKeyJwk, privateKeyJwk: id.privateKeyJwk, keyType: "jwk", displayName: "A", createdAt: "2026-01-01T00:00:00.000Z" }));
ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
ok(!!(await ensureAccountKeyCert({ allowTouch: false })), "0 this device has its account key certificate");

const S = "space-smoke-wishes";
const now = Date.now();
const wish = { id: "w-1", spaceId: S, authorId: A, text: "Eine Bank am Bach", category: "Idee", status: "neu", createdAt: new Date(now - 1000).toISOString(), updatedAt: new Date(now - 1000).toISOString() };
const ex = { spaceId: S, kind: "wish" };

// 1
const proof = await sig.createWishWriteProof("wish", wish);
ok(proof && proof.signer_id === A && proof.record_id === "w-1" && typeof proof.account_signature === "string", "1 a member signs a wish", JSON.stringify(proof)?.slice(0, 200));
const signed = { ...wish, writeProof: proof };
const held = await sig.verifyWishWriteProof(signed, ex);
ok(held === signed.writeProof, "1 the check answers the record's own proof", JSON.stringify(held)?.slice(0, 120));
// 2
ok((await sig.verifyWishWriteProof({ ...signed, text: "Ein Parkplatz" }, ex)) === null, "2 a changed text breaks it");
ok((await sig.verifyWishWriteProof(signed, { ...ex, spaceId: "space-other" })) === null, "2 another house breaks it");
ok((await sig.verifyWishWriteProof(signed, { ...ex, kind: "ballot" })) === null, "2 another kind breaks it");
// 3
const verdict = { id: "verdict:w-1", spaceId: S, itemId: "w-1", status: "angenommen", updatedAt: new Date(now - 1000).toISOString() };
const p0 = { v: 1, signer_kind: "node", space_id: S, record_kind: "verdict", record_id: verdict.id, signer_id: "node-smoke" };
ok(sig.isWishNodeProof(p0) && !sig.isWishNodeProof(proof), "3 a node proof is told from a member's");
const nodeRec = { ...verdict, writeProof: { ...p0, node_signature: await signData({ keyType: "jwk", privateKeyJwk: node.privateKeyJwk }, sig.wishWriteCanonical(p0, verdict)) } };
const nex = { spaceId: S, kind: "verdict", nodeId: "node-smoke", nodeKeyJwk: node.publicKeyJwk };
ok((await sig.verifyWishNodeProof(nodeRec, nex)) === nodeRec.writeProof, "3 the node's proof holds with its key");
ok((await sig.verifyWishNodeProof(nodeRec, { ...nex, nodeKeyJwk: other.publicKeyJwk })) === null, "3 not with another key");
// 4
const ahead = { ...wish, id: "w-2", updatedAt: new Date(now + 6 * 60_000).toISOString() };
ok((await sig.createWishWriteProof("wish", ahead)) !== null, "4 a record dated ahead can be signed …");
ok((await sig.verifyWishWriteProof({ ...ahead, writeProof: await sig.createWishWriteProof("wish", ahead) }, ex)) === null, "4 … but is refused");
// 5
const D = rules.WISH_RULE_DEFAULTS;
ok(rules.wishRulesAreValid(D), "5 the defaults are valid rules");
ok(!rules.wishRulesAreValid({ ...D, ladder: [{ from: 2, days: 7 }, { from: 4, days: 1 }] }), "5 a falling ladder is not");
ok(!rules.wishRulesAreValid({ ...D, categories: ["Idee", "IDEE"] }), "5 a twin category is not");
ok(rules.sameWishRules(D, JSON.parse(JSON.stringify(D))) && !rules.sameWishRules(D, { ...D, windowDays: 30 }), "5 the same rules are told from others");
// 6
ok(rules.pointsFor("spam", D) === 1 && rules.pointsFor("insult", D) === 2, "6 points per offence");
ok(rules.lockDaysFor(1, D) === 0 && rules.lockDaysFor(4, D) === 7 && rules.lockDaysFor(99, D) === 30, "6 lock days from the ladder");
ok(!rules.banSuggested(9, D) && rules.banSuggested(10, D) && !rules.banSuggested(999, { ...D, banSuggestAt: null }), "6 the ban suggestion");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
