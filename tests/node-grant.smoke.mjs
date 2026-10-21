// 3510am — the house grant for a node (src/app/lib/node-grant.ts), real keys.
//
// The founder's phone and tablet share one account key; the house roster
// carries the phone's device proof listing the tablet (as in
// founder-sibling-signing.smoke.mjs). Measured:
//   1. the phone grants a node; a member's check (against the founder) takes it;
//      signed on the tablet AS the phone it is taken too
//   2. a changed node key, a flipped `active`, another house, another founder,
//      a grant from the future: refused
//   3. the receive gate: newer per node only, the local one is the floor; a
//      withdrawal (newer, `active: false`) ends what `activeNodeGrant` returns
//   4. after a founder hand-over an earlier founder's grant counts no more
//   5. what the acting founder device has to sign: a main house-wide node
//      without a grant gets one, a traffic node and a room node none, a node
//      that is gone gets its withdrawal, a holding grant nothing
//
// Run: `npx tsx tests/node-grant.smoke.mjs`.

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
const {
  createNodeGrant, verifyNodeGrant, verifyIncomingNodeGrants, combineNodeGrants, activeNodeGrant, nodeGrantsToSign,
} = await import("../src/app/lib/node-grant.ts");

let ok = 0, fail = 0;
const expect = (c, label) => { if (c) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };

async function makeDevice(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
function installIdentity(device, accountKey) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk, privateKeyJwk: device.privateKeyJwk,
    keyType: "jwk", displayName: device.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKey.publicKeyJwk, privateKeyJwk: accountKey.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
}
const nodeKey = async () => {
  const { publicKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { kty: "EC", crv: "P-256", x: publicKeyJwk.x, y: publicKeyJwk.y };
};

const phone = await makeDevice("Gründer");
const tablet = await makeDevice("Gründer");
const heir = await makeDevice("Erbe");
const account = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const SPACE = "space-3510am";
const NODE = "node-AAAAAAAAAAAAAAAAAAAAAA";
const KEY = await nodeKey();

installIdentity(phone, account);
const phoneCert = await ensureAccountKeyCert({ allowTouch: false });
installIdentity(tablet, account);
const tabletCert = await ensureAccountKeyCert({ allowTouch: false });
store.set("aregoland_spaces", JSON.stringify([{
  id: SPACE, founderId: phone.deviceId, name: "Haus", members: [{ deviceId: phone.deviceId, role: "founder", memberDevices: {
    devices: [{ deviceId: tablet.deviceId, publicKeyJwk: tablet.publicKeyJwk, accountKeyCert: tabletCert }],
    issuedAt: "2026-10-21T00:00:00.000Z", identityPublicKeyJwk: phone.publicKeyJwk, accountKeyJwk: account.publicKeyJwk, accountKeyCert: phoneCert, sig: "x",
  } }],
}]));
installIdentity(phone, account);

console.log("1. granted and checked");
const g1 = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: KEY, active: true });
expect(!!g1 && g1.active && g1.node_key_jwk.x === KEY.x, "the phone grants the node");
expect(await verifyNodeGrant(g1, { spaceId: SPACE, founderId: phone.deviceId }), "a member's check against the founder takes it");
installIdentity(tablet, account);
const gT = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: KEY, active: true, previousIssuedAt: g1.issued_at });
expect(!!gT && gT.founder_id === phone.deviceId && await verifyNodeGrant(gT, { spaceId: SPACE, founderId: phone.deviceId }),
  "signed on the tablet AS the phone, it is taken too");
installIdentity(phone, account);
expect(await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: "device-x", nodeKeyJwk: KEY, active: true }) === null,
  "no grant for something that is no node id");
expect(await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: { ...KEY, d: "secret" }, active: true }) === null,
  "no grant for a key with a private part");

console.log("2. what is refused");
const other = await nodeKey();
expect(!(await verifyNodeGrant({ ...g1, node_key_jwk: other }, { spaceId: SPACE, founderId: phone.deviceId })), "another node key");
expect(!(await verifyNodeGrant({ ...g1, active: false }, { spaceId: SPACE, founderId: phone.deviceId })), "a flipped `active`");
expect(!(await verifyNodeGrant({ ...g1, space_id: "space-other" }, { spaceId: "space-other", founderId: phone.deviceId })), "another house");
expect(!(await verifyNodeGrant(g1, { spaceId: SPACE, founderId: heir.deviceId })), "checked against another founder");
const future = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: KEY, active: true, issuedAt: Date.now() + 60 * 60 * 1000 });
expect(!(await verifyNodeGrant(future, { spaceId: SPACE, founderId: phone.deviceId })), "a grant from the future");

console.log("3. the receive gate and the withdrawal");
const fresh = await verifyIncomingNodeGrants({ spaceId: SPACE, founderId: phone.deviceId, local: [], incoming: [g1] });
expect(fresh.length === 1, "a new grant is taken");
const stale = await verifyIncomingNodeGrants({ spaceId: SPACE, founderId: phone.deviceId, local: [gT], incoming: [g1] });
expect(stale.length === 0, "an older one than the local is not even checked");
const forged = await verifyIncomingNodeGrants({ spaceId: SPACE, founderId: phone.deviceId, local: [], incoming: [{ ...g1, issued_at: g1.issued_at + 5 }] });
expect(forged.length === 0, "a re-stamped one does not verify");
const house = { id: SPACE, founderId: phone.deviceId, nodeGrants: combineNodeGrants([], fresh, SPACE) };
expect(activeNodeGrant(house, NODE)?.issued_at === g1.issued_at, "the node holds the grant");
const off = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: KEY, active: false, previousIssuedAt: gT.issued_at });
const offIn = await verifyIncomingNodeGrants({ spaceId: SPACE, founderId: phone.deviceId, local: house.nodeGrants, incoming: [off] });
const after = { ...house, nodeGrants: combineNodeGrants(house.nodeGrants, offIn, SPACE) };
expect(offIn.length === 1 && activeNodeGrant(after, NODE) === null, "a newer withdrawal ends it");
expect(activeNodeGrant({ ...house, founderId: heir.deviceId }, NODE) === null, "4. after a hand-over the earlier founder's grant counts no more");

console.log("5. what the acting founder device signs");
const row = (id, key, extra = {}) => ({ id, status: "active", kind: "main", scoped_rooms: [], public_key: JSON.stringify(key), ...extra });
const NODE2 = "node-BBBBBBBBBBBBBBBBBBBBBB";
const NODE3 = "node-CCCCCCCCCCCCCCCCCCCCCC";
const todo = nodeGrantsToSign({ id: SPACE, founderId: phone.deviceId, nodeGrants: [] }, [
  row(NODE, KEY), row(NODE2, other, { kind: "traffic" }), row(NODE3, other, { scoped_rooms: ["r1"] }),
]);
expect(todo.length === 1 && todo[0].nodeId === NODE && todo[0].active, "a main house-wide node gets a grant, a traffic node and a room node none");
expect(nodeGrantsToSign(house, [row(NODE, KEY)]).length === 0, "a holding grant needs nothing");
const gone = nodeGrantsToSign(house, []);
expect(gone.length === 1 && gone[0].nodeId === NODE && gone[0].active === false, "a node that is gone gets its withdrawal");
const rekeyed = nodeGrantsToSign(house, [row(NODE, other)]);
expect(rekeyed.length === 1 && rekeyed[0].active && rekeyed[0].nodeKeyJwk.x === other.x, "a node with another key than the grant names is granted anew");

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
