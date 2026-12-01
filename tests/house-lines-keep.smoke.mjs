// 5567 (card 6.73) — the app keeps its houses' house line addresses.
//
// The server's node list carries per node `house_line: {url, sig}` (the
// node's own wss door, signed by its node key). The app takes an address only
// when the node key the house's current founder-signed grant names signed
// exactly it (`verifyNodeHouseLines`, the core), and keeps the checked list
// beside the house (`aregoland_house_lines_<house>`, `keepHouseLines`). Real
// keys, real core; the node signs with the daemon's own string.
//
//   1. a signed address is kept and read back (`houseLinesOf`)
//   2. the server's word counts for nothing: a swapped address, another key,
//      a node without grant — nothing of it is kept
//   3. two nodes, two addresses: the list
//   4. no address left: the key goes; a house this device does not hold
//      keeps nothing
//   5. the grant withdrawn: the address goes at the next read
//
// Run: `npx tsx tests/house-lines-keep.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { keepHouseLines, houseLinesOf } = await import("../src/app/lib/node-sender-keys.ts");
const { canonicalNodeHouseLineString } = await import("../src/app/lib/node-olm-bundle.ts");
const daemon = await import("../daemon/ws-client.js");
const { importPrivateKey, signWithKey } = await import("../daemon/identity.js");

// ── the founder's device ─────────────────────────────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-11-30T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });

// ── two nodes ────────────────────────────────────────────────────────────────
const SPACE = "space-5567-lines";
const nodeOf = async (id) => {
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { id, pub: { kty: "EC", crv: "P-256", x: kp.publicKeyJwk.x, y: kp.publicKeyJwk.y }, key: await importPrivateKey(kp.privateKeyJwk) };
};
const A = await nodeOf("node-AAAAAAAAAAAAAAAAAAAAAA");
const B = await nodeOf("node-BBBBBBBBBBBBBBBBBBBBBB");
const URL_A = "wss://haus.example.org:8443";
const URL_B = "wss://zweiter.example.org";
const row = async (node, url, key = node.key) => ({ id: node.id, status: "active", house_line: { url, sig: await signWithKey(key, daemon.canonicalNodeHouseLineString(node.id, url)) } });

ok(canonicalNodeHouseLineString(A.id, URL_A) === daemon.canonicalNodeHouseLineString(A.id, URL_A), "setup: the app's string is the daemon's");

localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const gA = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: A.id, nodeKeyJwk: A.pub, active: true });
const gB = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: B.id, nodeKeyJwk: B.pub, active: true });
ok(gA && gB, "setup: the founder grants both nodes");
const setGrants = (grants) => localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, name: "Haus", channels: [], rooms: [], removedMembers: [], nodeGrants: grants,
  members: [{ deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: "2026-11-30T00:00:00Z" }] }]));
const KEY = `aregoland_house_lines_${SPACE}`;

console.log("1. a signed address is kept");
setGrants([gA]);
let kept = keepHouseLines(SPACE, [await row(A, URL_A)]);
ok(kept?.length === 1 && kept[0].nodeId === A.id && kept[0].url === URL_A, `1 the checked list (${JSON.stringify(kept)})`);
ok(houseLinesOf(SPACE).length === 1 && houseLinesOf(SPACE)[0].url === URL_A, "1 kept beside the house, read back");
ok(JSON.parse(localStorage.getItem(KEY) ?? "null")?.[0]?.url === URL_A, "1 under its own key");

console.log("2. the server's word counts for nothing");
const good = await row(A, URL_A);
kept = keepHouseLines(SPACE, [{ ...good, house_line: { ...good.house_line, url: "wss://evil.example.org:8443" } }]);
ok(kept?.length === 0 && localStorage.getItem(KEY) === null, "2 an address swapped under the signature: nothing kept, the old one gone");
kept = keepHouseLines(SPACE, [await row(A, URL_A, B.key)]);
ok(kept?.length === 0 && houseLinesOf(SPACE).length === 0, "2 signed by another key: nothing kept");
kept = keepHouseLines(SPACE, [await row(B, URL_B)]);
ok(kept?.length === 0, "2 a node without a grant: nothing kept");

console.log("3. two nodes, the list");
setGrants([gA, gB]);
kept = keepHouseLines(SPACE, [await row(A, URL_A), await row(B, URL_B)]);
ok(kept?.length === 2 && houseLinesOf(SPACE).map((l) => l.url).join(" ") === `${URL_A} ${URL_B}`, `3 both addresses kept (${JSON.stringify(houseLinesOf(SPACE))})`);

console.log("4. nothing left, a foreign house");
kept = keepHouseLines(SPACE, [{ id: A.id, status: "active" }]);
ok(kept?.length === 0 && localStorage.getItem(KEY) === null, "4 no address in the list: the key goes");
ok(keepHouseLines("space-not-mine", [await row(A, URL_A)]) === null && localStorage.getItem("aregoland_house_lines_space-not-mine") === null, "4 a house this device does not hold keeps nothing");

console.log("5. the grant withdrawn");
keepHouseLines(SPACE, [await row(A, URL_A)]);
await new Promise((r) => setTimeout(r, 5));
const gAoff = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: A.id, nodeKeyJwk: A.pub, active: false });
setGrants([gA, gAoff]);
kept = keepHouseLines(SPACE, [await row(A, URL_A)]);
ok(houseLinesOf(SPACE).length === 0, `5 withdrawn: the address goes (${JSON.stringify(kept)})`);

finish();
