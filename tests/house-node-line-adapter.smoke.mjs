// 4017d — the node's line, its channel keys and joins through it run on the
// core (card 6 part 10c): `node-member-line.ts`, `node-sender-keys.ts` and
// `node-join.ts` keep their exports as adapters. This drives the real adapters
// over the real core with real founder-signed grants.
//
//   1 a frame is read only in its form
//   2 an opened message counts for its own house; a house sync hands back its own state
//   3 the house's readers: a node with a holding grant, not a withdrawn one
//   4 a node's channel key is taken for a member, never in this device's own name
//   5 a join answer brings the founder's grant (the caller's own object), not for another founder
//   6 a request is sealed for at most three nodes whose grant holds
//   7 the node's request rows keep their bounds
//
// MUTANT (tests/mutants/tests/house-node-line-adapter.smoke.mjs.patch):
// the join answer hands back the core's copy instead of the caller's grant → ✗ 5.
//
// Lauf: npx tsx tests/house-node-line-adapter.smoke.mjs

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
const ml = await import("../src/app/lib/node-member-line.ts");
const sk = await import("../src/app/lib/node-sender-keys.ts");
const nj = await import("../src/app/lib/node-join.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const F = await deriveDeviceIdFromJwk(id.publicKeyJwk);
ls.set("aregoland_identity", JSON.stringify({ deviceId: F, publicKeyJwk: id.publicKeyJwk, privateKeyJwk: id.privateKeyJwk, keyType: "jwk", displayName: "F", createdAt: "2026-01-01T00:00:00.000Z" }));
ls.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
ok(!!(await ensureAccountKeyCert({ allowTouch: false })), "0 this device has its account key certificate");

const S = "space-smoke-line";
const nodeKey = async () => { const k = await exportKeyPairAsJWK(await generateIdentityKeyPair()); return { kty: "EC", crv: "P-256", x: k.publicKeyJwk.x, y: k.publicKeyJwk.y }; };
const grantFor = async (nodeId, extra = {}) => ng.createNodeGrant({ spaceId: S, founderId: F, nodeId, nodeKeyJwk: await nodeKey(), active: true, ...extra });
const gA = await grantFor("node-smokeline1");
const gB = await grantFor("node-smokeline2");
const gC = await grantFor("node-smokeline3");
const gD = await grantFor("node-smokeline4");
const gAoff = await ng.createNodeGrant({ spaceId: S, founderId: F, nodeId: "node-smokeline1", nodeKeyJwk: gA.node_key_jwk, active: false, previousIssuedAt: gA.issued_at });

// 1
const head = ml.nodeFrameHead({ space_id: S, node_id: "node-smokeline1", target_device_id: "dev-me", olm_message: { type: 1, body: "b" }, admin: true });
ok(head && head.spaceId === S && head.nodeId === "node-smokeline1" && head.type === 1 && !("admin" in head), "1 a frame is read in its form", JSON.stringify(head));
ok(ml.nodeFrameHead({ space_id: S, node_id: "node-smokeline1", olm_message: { type: 2, body: "b" } }) === null, "1 an Olm type of another kind is not opened");
// 2
ok(ml.nodeMessageNamesHouse({ kind: "room_tasks", spaceId: S, tasks: new Array(1000).fill({ id: "t" }) }, S) && !ml.nodeMessageNamesHouse({ kind: "room_tasks", spaceId: "other" }, S), "2 an opened message counts only for its own house");
const msg = { kind: "house_sync", state: { space_id: S, members: [] } };
ok(ml.houseSyncStateFor(msg, S) === msg.state && ml.houseSyncStateFor({ state: { space_id: "other" } }, S) === null, "2 a house sync hands back its own state, never another house's");
// 3
const house = { id: S, founderId: F, nodeGrants: [gA, gB], members: [{ deviceId: F }, { deviceId: "dev-m" }] };
// Newest grant first, as the merge orders them.
ok(JSON.stringify(sk.houseNodeReaders(house)) === JSON.stringify(["node-smokeline2", "node-smokeline1"]), "3 the nodes with a holding grant read the house, newest grant first", JSON.stringify(sk.houseNodeReaders(house)));
ok(!sk.houseNodeReaders({ ...house, nodeGrants: [gA, gAoff] }).includes("node-smokeline1"), "3 a withdrawn node reads no more");
// 4
const key = "B".repeat(43) + "=";
const taken = sk.nodeSenderKeyTaken({ channelId: "ch", authorId: "dev-m", keyBase64: key }, { spaceId: S, nodeId: "node-smokeline1", myDeviceId: "dev-me" }, house);
ok(taken && taken.authorId === "dev-m" && taken.keyBase64 === key, "4 a node's channel key is taken for a member");
ok(sk.nodeSenderKeyTaken({ channelId: "ch", authorId: "dev-m", keyBase64: key }, { spaceId: S, nodeId: "node-smokeline1", myDeviceId: "dev-m" }, house) === null, "4 never in this device's own name");
// 5
const answer = { space_id: S, action: "approve", node_id: "node-smokeline1", node_grant: gA };
const got = await nj.nodeGrantsForJoinAnswer(answer, { gruender_id: F });
ok(got.length === 1 && got[0] === answer.node_grant, "5 a join answer brings the founder's grant, as the caller's own object", JSON.stringify(got).slice(0, 120));
ok((await nj.nodeGrantsForJoinAnswer(answer, { gruender_id: "someone-else" })).length === 0, "5 not for a founder this device did not ask");
// 6
const row = (g) => ({ id: g.node_id, status: "active", kind: "main", grant: g, olm_bundle: { v: 1 } });
const targets = await nj.nodeJoinSealTargets({ spaceId: S, founderId: F }, [row(gA), row(gB), row({ ...gC, active: false }), row(gC), row(gD)]);
ok(targets.length === 3 && targets.map((t) => t.node_id).join() === "node-smokeline1,node-smokeline2,node-smokeline3" && targets[0].node_key_jwk.x === gA.node_key_jwk.x, "6 sealed for at most three nodes whose grant holds", JSON.stringify(targets.map((t) => t.node_id)));
// 7
const rows = nj.nodeJoinRequestRows({ requests: Array.from({ length: 60 }, (_, i) => ({ user_id: `u${i}`, user_name: "n".repeat(300), name_kind: "fullName" })) }, { spaceId: S, nodeId: "node-smokeline1" }, "2026-11-06T00:00:00.000Z");
ok(rows.length === 50 && rows[0].user_name.length === 200 && rows[0].name_kind === "fullName" && rows[0].via_node === "node-smokeline1" && rows[0].erstellt_am === "2026-11-06T00:00:00.000Z", "7 the node's request rows keep their bounds");
const named = nj.nodeJoinNameMessage({ spaceId: S, joinName: "  Erna ", alId: "" });
ok(named && named.displayName === "Erna" && !("alId" in named) && nj.nodeJoinDecisionMessage({ space_id: S, user_id: "u" }, "approve") === null, "7 the name and decision messages");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
