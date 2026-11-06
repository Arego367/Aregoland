// 4017a — the house grant for a node and the node's keys run on the core
// (card 6 part 10a): `node-grant.ts` and `node-olm-bundle.ts` are adapters.
// This drives the real adapters over the real core with real keys.
//
//   1 the founder signs a grant for a node; the check holds against him
//   2 a flipped withdrawal, another house or another founder breaks it
//   3 a sync's grant comes in once, as the caller's own object
//   4 the grant that holds now; a withdrawal ends it
//   5 the duty: a new node gets a grant, a gone one a withdrawal, the server's copy is posted
//   6 the node's Olm bundle holds under the granted key, not under another
//   7 the node's MLS KeyPackages hold as signed, not with one slipped in
//
// MUTANT (tests/mutants/tests/house-node-grants-adapter.smoke.mjs.patch):
// the adapter hands back the core's copy instead of the caller's grant → ✗ 3.
//
// Lauf: npx tsx tests/house-node-grants-adapter.smoke.mjs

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
const ng = await import("../src/app/lib/node-grant.ts");
const ob = await import("../src/app/lib/node-olm-bundle.ts");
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
const F = await deriveDeviceIdFromJwk(id.publicKeyJwk);
ls.set("aregoland_identity", JSON.stringify({ deviceId: F, publicKeyJwk: id.publicKeyJwk, privateKeyJwk: id.privateKeyJwk, keyType: "jwk", displayName: "F", createdAt: "2026-01-01T00:00:00.000Z" }));
ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
ok(!!(await ensureAccountKeyCert({ allowTouch: false })), "0 this device has its account key certificate");

const S = "space-smoke-nodes";
const N = "node-smoke0001";
const key = { kty: "EC", crv: "P-256", x: node.publicKeyJwk.x, y: node.publicKeyJwk.y };
const ex = { spaceId: S, founderId: F };

// 1
const grant = await ng.createNodeGrant({ spaceId: S, founderId: F, nodeId: N, nodeKeyJwk: { ...node.publicKeyJwk, ext: true }, active: true });
ok(grant && grant.node_id === N && grant.founder_id === F && JSON.stringify(grant.node_key_jwk) === JSON.stringify(key), "1 the founder signs a grant", JSON.stringify(grant)?.slice(0, 200));
ok(await ng.verifyNodeGrant(grant, ex), "1 it holds against him");
ok((await ng.createNodeGrant({ spaceId: S, founderId: "someone-else", nodeId: N, nodeKeyJwk: key, active: true })) === null, "1 not on a device that is not the founder");
// 2
const back = await ng.createNodeGrant({ spaceId: S, founderId: F, nodeId: N, nodeKeyJwk: key, active: false, previousIssuedAt: grant.issued_at });
ok(back && back.issued_at > grant.issued_at && (await ng.verifyNodeGrant(back, ex)), "2 the withdrawal is newer and holds");
ok(!(await ng.verifyNodeGrant({ ...back, active: true }, ex)), "2 flipped back to active it breaks");
ok(!(await ng.verifyNodeGrant(grant, { ...ex, spaceId: "space-other" })), "2 another house breaks it");
ok(!(await ng.verifyNodeGrant(grant, { ...ex, founderId: "someone-else" })), "2 another founder breaks it");
// 3
const incoming = [grant];
const taken = await ng.verifyIncomingNodeGrants({ spaceId: S, founderId: F, local: [], incoming });
ok(taken.length === 1 && taken[0] === incoming[0], "3 a sync's grant comes in as the caller's own object", JSON.stringify(taken).slice(0, 120));
ok((await ng.verifyIncomingNodeGrants({ spaceId: S, founderId: F, local: [grant], incoming })).length === 0, "3 once only");
// 4
const space = { id: S, founderId: F, nodeGrants: [grant], members: [{ deviceId: F }] };
ok(ng.activeNodeGrant(space, N) === grant, "4 the grant holds now (the caller's own object)");
const merged = ng.combineNodeGrants(space.nodeGrants, [back], S);
ok(merged.length === 1 && merged[0] === back && ng.activeNodeGrant({ ...space, nodeGrants: merged }, N) === null, "4 a withdrawal ends it");
// 5
const row = { id: N, status: "active", kind: "main", scoped_rooms: [], public_key: JSON.stringify(key) };
const fresh = ng.nodeGrantsToSign({ id: S, founderId: F, nodeGrants: [] }, [row]);
ok(fresh.length === 1 && fresh[0].nodeId === N && fresh[0].active === true, "5 a new node gets a grant", JSON.stringify(fresh));
ok(ng.nodeGrantsToSign(space, [row]).length === 0, "5 a node that holds one gets none");
ok(ng.nodeGrantsToSign(space, [row], new Set([N]))[0]?.active === true, "5 a grant under a retired key is signed anew");
const gone = ng.nodeGrantsToSign(space, []);
ok(gone.length === 1 && gone[0].active === false && gone[0].previousIssuedAt === grant.issued_at, "5 a gone node gets a withdrawal");
const post = ng.nodeGrantsToPost([grant], [{ ...row, grant_issued_at: grant.issued_at, grant: { issued_at: grant.issued_at } }]);
ok(post.length === 1 && post[0] === grant, "5 a copy the server kept without signature is posted again");
ok(ng.nodeGrantsToPost([grant], [{ ...row, grant_issued_at: grant.issued_at, grant }]).length === 0, "5 a copy it holds is not");
// 6
const IK = "aWRlbnRpdHk", FK = "ZmFsbGJhY2s";
const olmSig = await signData({ keyType: "jwk", privateKeyJwk: node.privateKeyJwk }, ob.canonicalNodeOlmBundleString(N, IK, FK));
const bundle = { v: 1, node_id: N, olm: { identityKey: IK, fallbackKey: FK, sig: olmSig } };
const olm = await ob.verifyNodeOlmBundle(space, bundle);
ok(olm && olm.nodeId === N && olm.identityKey === IK && olm.fallbackKey === FK, "6 the Olm bundle holds under the granted key", JSON.stringify(olm));
const foreignSig = await signData({ keyType: "jwk", privateKeyJwk: other.privateKeyJwk }, ob.canonicalNodeOlmBundleString(N, IK, FK));
ok((await ob.verifyNodeOlmBundle(space, { ...bundle, olm: { ...bundle.olm, sig: foreignSig } })) === null, "6 not under another key");
// 7
const kps = ["a3Ax", "a3Ay"];
const mlsSig = await signData({ keyType: "jwk", privateKeyJwk: node.privateKeyJwk }, ob.canonicalNodeMlsKeyPackagesString(N, kps));
const withMls = { ...bundle, mls: { keyPackages: kps, sig: mlsSig } };
ok(JSON.stringify(await ob.verifyNodeMlsKeyPackages(space, withMls)) === JSON.stringify(kps), "7 the KeyPackages hold as signed");
ok((await ob.verifyNodeMlsKeyPackages(space, { ...withMls, mls: { ...withMls.mls, keyPackages: [...kps, "a3Az"] } })) === null, "7 not with one slipped in");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
