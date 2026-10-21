// 3510cd — after the founder account's key turns over, the founder's records
// are signed anew with the new key (src/app/lib/founder-record-currency.ts,
// founder-record-resign.ts, node-grant.ts, space-cloud-folder-share-policy.ts).
//
// Real keys and a real rotation: the founder device signs a folder policy and
// a node grant with account key K1; the account key then turns over K1 → K2
// (a signed succession absorbed into the lineage, as at a device removal).
// Measured:
//   1. before the rotation nothing counts as „signed with a retired key"
//   2. after it, both records do
//   3. the node grant is due again (`nodeGrantsToSign` with the retired set)
//   4. the folder policy is signed anew — same content, K2, a newer stamp —
//      and members' check against the founder takes it
//   5. a second round signs nothing more
//
// Run: `npx tsx tests/founder-record-resign.smoke.mjs`.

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
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createAccountKeySuccession, absorbAccountKeySuccessions } = await import("../src/app/lib/account-key-lineage.ts");
const { signedWithRetiredKey, retiredKeyRecords } = await import("../src/app/lib/founder-record-currency.ts");
const { createNodeGrant, nodeGrantsToSign } = await import("../src/app/lib/node-grant.ts");
const {
  createSignedFolderSharePolicy, verifySignedFolderSharePolicy, resignRetiredFolderSharePolicies,
} = await import("../src/app/lib/space-cloud-folder-share-policy.ts");

let ok = 0, fail = 0;
const expect = (c, label) => { if (c) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };

const phone = await (async () => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
})();
const K1 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const K2 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const install = (accountKey) => {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk, privateKeyJwk: phone.privateKeyJwk,
    keyType: "jwk", displayName: "Gründer", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKey.publicKeyJwk, privateKeyJwk: accountKey.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
};
const SPACE = "space-3510cd";
const NODE = "node-AAAAAAAAAAAAAAAAAAAAAA";

install(K1);
await ensureAccountKeyCert({ allowTouch: false });
const nk = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const NODE_KEY = { kty: "EC", crv: "P-256", x: nk.publicKeyJwk.x, y: nk.publicKeyJwk.y };
const grant = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: NODE_KEY, active: true });
const policy = await createSignedFolderSharePolicy({
  spaceId: SPACE, folderId: "folder-1", founderId: phone.deviceId, mode: "restricted", roles: ["admin"], memberDeviceIds: [],
});
store.set("aregoland_spaces", JSON.stringify([{
  id: SPACE, founderId: phone.deviceId, name: "Haus", members: [{ deviceId: phone.deviceId, role: "founder" }],
  nodeGrants: [grant], folderSharePolicies: [policy],
}]));
const house = () => JSON.parse(store.get("aregoland_spaces"))[0];
const row = { id: NODE, status: "active", kind: "main", scoped_rooms: [], public_key: JSON.stringify(NODE_KEY) };

console.log("1. before the rotation");
expect(!!grant && !!policy, "node grant and folder policy signed with K1");
expect(!(await signedWithRetiredKey(grant)) && !(await signedWithRetiredKey(policy)), "nothing counts as signed with a retired key");
expect(nodeGrantsToSign(house(), [row]).length === 0, "the node grant holds — nothing to sign");

console.log("2. the account key turns over K1 → K2");
const succession = await createAccountKeySuccession("rotate", K1, K2);
expect(!!succession && (await absorbAccountKeySuccessions([succession], phone.deviceId)) >= 0, "the succession is absorbed");
expect(await signedWithRetiredKey(grant) && await signedWithRetiredKey(policy), "both records now count as signed with a retired key");
const retired = new Set((await retiredKeyRecords(house().nodeGrants)).map((g) => g.node_id));
const due = nodeGrantsToSign(house(), [row], retired);
expect(due.length === 1 && due[0].nodeId === NODE && due[0].active, "3. the node grant is due again");

console.log("4. the folder policy is signed anew");
install(K2);
await ensureAccountKeyCert({ allowTouch: false });
expect(await resignRetiredFolderSharePolicies(SPACE) === 1, "one policy re-signed");
const after = house().folderSharePolicies.find((p) => p.folder_id === "folder-1");
expect(after.founder_account_key_jwk.x === K2.publicKeyJwk.x, "it carries K2");
expect(after.issued_at > policy.issued_at && after.mode === "restricted" && after.roles.join() === "admin", "a newer stamp, the same content");
expect(await verifySignedFolderSharePolicy(after, { spaceId: SPACE, founderId: phone.deviceId }), "a member's check against the founder takes it");
expect(!(await signedWithRetiredKey(after)), "and it is no longer on a retired key");
expect(await resignRetiredFolderSharePolicies(SPACE) === 0, "5. a second round signs nothing more");

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
