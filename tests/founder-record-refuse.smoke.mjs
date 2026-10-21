// 3510ce — members refuse NEW founder records signed with a retired account
// key; kept local ones and withdrawals still count
// (src/app/lib/founder-record-currency.ts and the receive gates in
// space-fsk-grant.ts, space-role-signature.ts, node-grant.ts,
// space-cloud-folder-share-policy.ts, space-room-rights-sync.ts).
//
// Real keys and a real rotation: the founder signs an FSK grant, a role grant,
// a delegation and its withdrawal, a node grant and a folder policy with
// account key K1; the key then turns over K1 → K2 (a signed succession
// absorbed into the lineage, as at a device removal — the removed device still
// holds K1). Measured, on a member's receive gates:
//   1. a K1 record arriving NEW is refused (FSK, role grant, delegation, node
//      grant, folder policy)
//   2. the same content signed with K2 is taken
//   3. a K1 role grant / delegation the member already KEEPS stays
//   4. a K1 withdrawal of a delegation still counts
//
// Run: `npx tsx tests/founder-record-refuse.smoke.mjs`.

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
const { createSpaceFskGrant, resolveIncomingSpaceFskGrant } = await import("../src/app/lib/space-fsk-grant.ts");
const {
  createRoleGrant, createRoleDelegation, computeBestGrants, mergeRoleDelegations, CAP_ASSIGN_ROLES,
} = await import("../src/app/lib/space-role-signature.ts");
const { createNodeGrant, verifyIncomingNodeGrants } = await import("../src/app/lib/node-grant.ts");
const {
  createSignedFolderSharePolicy, verifyIncomingFolderSharePolicies,
} = await import("../src/app/lib/space-cloud-folder-share-policy.ts");

let ok = 0, fail = 0;
const expect = (c, label) => { if (c) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const device = async () => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
};
const phone = await device();
const member = await device();
const admin = await device();
const K1 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const K2 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const SPACE = "space-3510ce";
const NODE = "node-BBBBBBBBBBBBBBBBBBBBBB";
store.set("aregoland_spaces", JSON.stringify([{
  id: SPACE, founderId: phone.deviceId, name: "Haus",
  members: [{ deviceId: phone.deviceId, role: "founder" }, { deviceId: member.deviceId, role: "guest" }],
}]));
const install = async (accountKey) => {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk, privateKeyJwk: phone.privateKeyJwk,
    keyType: "jwk", displayName: "Gründer", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKey.publicKeyJwk, privateKeyJwk: accountKey.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  await ensureAccountKeyCert({ allowTouch: false });
};
const nk = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const NODE_KEY = { kty: "EC", crv: "P-256", x: nk.publicKeyJwk.x, y: nk.publicKeyJwk.y };
const signAll = async (t) => ({
  fsk: await createSpaceFskGrant({ spaceId: SPACE, levels: [0, 6, 12], founderId: phone.deviceId, issuedAt: t }),
  role: await createRoleGrant({ spaceId: SPACE, targetDeviceId: member.deviceId, roles: ["admin"], now: t }),
  del: await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: admin.deviceId, capabilities: [CAP_ASSIGN_ROLES], now: t }),
  node: await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: NODE_KEY, active: true }),
  policy: await createSignedFolderSharePolicy({
    spaceId: SPACE, folderId: "folder-1", founderId: phone.deviceId, mode: "restricted", roles: ["admin"], memberDeviceIds: [],
  }),
});
const T0 = Date.now() - 60_000;
await install(K1);
const old = await signAll(T0);
const withdrawal = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: admin.deviceId, capabilities: [], now: T0 + 1000 });
expect(Object.values(old).every(Boolean) && !!withdrawal, "everything signed with K1");

// What a member's gates take of one set of records, with nothing kept locally.
const takes = async (r) => ({
  fsk: (await resolveIncomingSpaceFskGrant({
    spaceId: SPACE, founderId: phone.deviceId, localGrant: undefined, incomingGrant: r.fsk,
  })).via === "incoming",
  role: (await computeBestGrants(SPACE, phone.deviceId, [], [{ deviceId: member.deviceId, roleGrant: r.role }])).has(member.deviceId),
  del: (await mergeRoleDelegations(SPACE, phone.deviceId, [], [r.del])).length === 1,
  node: (await verifyIncomingNodeGrants({ spaceId: SPACE, founderId: phone.deviceId, local: [], incoming: [r.node] })).length === 1,
  policy: (await verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId: phone.deviceId, local: [], incoming: [r.policy] })).length === 1,
});
const before = await takes(old);
expect(Object.values(before).every(Boolean), `before the rotation every K1 record is taken ${JSON.stringify(before)}`);

console.log("the account key turns over K1 → K2");
const succession = await createAccountKeySuccession("rotate", K1, K2);
expect(!!succession && (await absorbAccountKeySuccessions([succession], phone.deviceId)) >= 0, "the succession is absorbed");

console.log("1. K1 records arriving new");
const after = await takes(old);
for (const [kind, took] of Object.entries(after)) expect(!took, `${kind}: refused`);

console.log("2. the same content signed with K2");
await install(K2);
const fresh = await signAll(T0 + 2000);
const freshTaken = await takes(fresh);
for (const [kind, took] of Object.entries(freshTaken)) expect(took, `${kind}: taken`);

console.log("3. what the member already keeps");
const keptGrant = await computeBestGrants(SPACE, phone.deviceId, [{ deviceId: member.deviceId, roleGrant: old.role }], []);
expect(keptGrant.get(member.deviceId)?.granted_at === old.role.granted_at, "a kept K1 role grant stays — no member loses a role it held");
const keptDel = await mergeRoleDelegations(SPACE, phone.deviceId, [old.del], [old.del]);
expect(keptDel.length === 1 && keptDel[0].issued_at === old.del.issued_at, "a kept K1 delegation stays, also when a sender repeats it");
const keptFsk = await resolveIncomingSpaceFskGrant({
  spaceId: SPACE, founderId: phone.deviceId, localGrant: old.fsk, incomingGrant: undefined,
});
expect(keptFsk.fskGrant?.issued_at === old.fsk.issued_at, "a kept K1 FSK grant stays");

console.log("4. a K1 withdrawal");
const withdrawn = await mergeRoleDelegations(SPACE, phone.deviceId, [old.del], [withdrawal]);
expect(withdrawn.length === 1 && withdrawn[0].capabilities.length === 0, "still counts — a retired key can take back, never hand out");

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
