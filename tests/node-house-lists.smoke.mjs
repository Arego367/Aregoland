// 3510db — the house's node publishes the house's reader lists
// (daemon/house-lists.js against src/app/lib/space-acl.ts `founderAclsOf`),
// and the founder's device stands back while the node keeps them
// (`nodeKeepsHouseLists`).
//
// The house is real: the founder's app signs the role matrix (with the admin
// switch for blocking), role grants into custom roles and the admin role, the
// node's grant; the node takes the house state through daemon/house-state.js.
// Measured:
//   1. from the same house the node computes exactly the founder's lists —
//      restricted channels (role, excluded member), `__call__`,
//      `__call_mod__`, `__moderate__`, `__helper__`
//   2. a role change in the next house state changes the node's lists the
//      same way the founder's
//   3. the publisher: a changed state goes out once, an unchanged one not, a
//      refused one again after the next login
//   4. the founder's device stands back only while a granted node of the
//      house is online in the server's list
//
// Run: `npx tsx tests/node-house-lists.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const appRoles = await import("../src/app/lib/space-role-signature.ts");
const appMatrix = await import("../src/app/lib/space-role-matrix-signature.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { founderAclsOf, nodeKeepsHouseLists } = await import("../src/app/lib/space-acl.ts");
const { forgetNodeLists } = await import("../src/app/lib/node-sender-keys.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { houseListsOf, createHouseLists } = await import("../daemon/house-lists.js");

const norm = (lists) => JSON.stringify(lists.map((e) => ({ c: e.channel_id, r: [...e.reader_ids].sort() })).sort((a, b) => (a.c < b.c ? -1 : 1)));

// ── the founder's device ─────────────────────────────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
const id = async () => (await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk));
const W = await id(); const A = await id(); const P = await id(); const X = await id();

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-house-lists-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510db";
const NODE = "node-LLLLLLLLLLLLLLLLLLLLLL";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });

// ── the house ────────────────────────────────────────────────────────────────
const t0 = Date.now();
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const roles = [
  { id: "r1", name: "Wache", color: "#0a0", permissions: { moderateCalls: true } },
  { id: "r2", name: "Sperre", color: "#a00", permissions: { moderateBlocks: true } },
];
const matrix = await appMatrix.createRoleMatrixGrant({ spaceId: SPACE, customRoles: roles, founderId: F.deviceId, admin: ["moderateBlocks"], updatedAt: t0 - 40_000 });
const gW = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: W, roles: ["Wache"], now: t0 - 30_000 });
const gA = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: A, roles: ["admin"], now: t0 - 30_000 });
const nodeGrant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
ok([matrix, gW, gA, nodeGrant].every(Boolean), "setup: the founder signs matrix, role grants and the node's grant");
const entry = (deviceId, name, r, extra = {}) => ({ deviceId, displayName: name, role: r, roles: [r], joinedAt: new Date(t0 - 60_000).toISOString(), ...extra });
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", rooms: [], removedMembers: [], nodeGrants: [nodeGrant],
  customRoles: roles, roleMatrix: matrix,
  channels: [
    { id: "ch-all", name: "Allgemein", isGlobal: true, readRoles: [], writeRoles: [] },
    { id: "ch-wache", name: "Wache", readRoles: ["Wache", "admin"], writeRoles: ["Wache"] },
    { id: "ch-ohne", name: "Ohne X", readRoles: ["guest"], writeRoles: [], excludedMemberIds: [X] },
  ],
  members: [entry(F.deviceId, "Fritz", "founder"), entry(W, "Wanda", "Wache", { roleGrant: gW }), entry(A, "Anton", "admin", { roleGrant: gA }),
    entry(P, "Paul", "guest"), entry(X, "Xena", "guest")] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();

console.log("1. the same lists as the founder's");
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
let st = await house.current();
const app1 = norm(founderAclsOf(space));
const node1 = norm(houseListsOf(st));
ok(app1 === node1, `node and founder compute the same lists`);
const lists = Object.fromEntries(houseListsOf(st).map((e) => [e.channel_id, e.reader_ids]));
ok(lists["ch-wache"].sort().join() === [W, A].sort().join() && !("ch-all" in lists), "a restricted channel lists its roles' readers; a global one is not gated");
ok(lists["ch-ohne"].includes(P) && !lists["ch-ohne"].includes(X), "an excluded member is not on its channel's list");
ok(lists.__call__.length === 5 && lists.__call_mod__.sort().join() === [F.deviceId, W, A].sort().join(), "the call: all members; its moderators: founder, admin, the moderateCalls role");
ok(lists.__moderate__.sort().join() === [F.deviceId, A].sort().join() && lists.__helper__.sort().join() === [F.deviceId, A].sort().join(),
  "blocking: founder and the admin (switch on); helpers: founder and admin");

console.log("2. a role change");
const gP = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: P, roles: ["Sperre"], now: Date.now() - 1_000 });
space = { ...space, members: space.members.map((m) => (m.deviceId === P ? { ...m, role: "Sperre", roles: ["Sperre"], roleGrant: gP, updatedAt: new Date().toISOString() } : m)) };
save();
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
st = await house.current();
ok(norm(founderAclsOf(space)) === norm(houseListsOf(st)) && houseListsOf(st).find((e) => e.channel_id === "__moderate__").reader_ids.includes(P),
  "after a role change both still agree (the new blocker is on `__moderate__`)");

console.log("3. the publisher");
const frames = [];
let clock = 1_000;
const publisher = createHouseLists({ spaceId: SPACE, send: (f) => { frames.push(f); return true; }, now: () => clock });
const v1 = publisher.setHouseState(st);
ok(frames.length === 1 && frames[0].type === "node_channel_acl" && frames[0].version === v1 && norm(frames[0].acls) === norm(houseListsOf(st)), "a new state's lists go out on the node's line");
ok(publisher.onResult({ version: v1, ok: true, channels: 6 }) && publisher.setHouseState(st) === null && frames.length === 1, "taken by the server — the same state again sends nothing");
space = { ...space, members: [...space.members, entry(await id(), "Neu", "guest", { joinedAt: new Date().toISOString() })] };
save();
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
const v2 = publisher.setHouseState(await house.current());
ok(frames.length === 2 && v2 > v1, "a member more → published again, with a higher version");
publisher.onResult({ version: v2, ok: false, error: "no_grant" });
const v3 = publisher.republish();
ok(frames.length === 3 && v3 > v2 && norm(frames[2].acls) === norm(frames[1].acls), "refused → after the next login it goes out again");

console.log("4. the founder's device stands back");
let online = true;
globalThis.fetch = async (url) => {
  if (String(url).includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], is_online: online }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
ok(await nodeKeepsHouseLists(space, F.deviceId), "the granted node is online → the founder's device does not publish");
online = false; forgetNodeLists();
ok(!(await nodeKeepsHouseLists(space, F.deviceId)), "the node is away → the founder's device publishes");
online = true; forgetNodeLists();
const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: nodeGrant.issued_at });
ok(!(await nodeKeepsHouseLists({ ...space, nodeGrants: [nodeGrant, withdrawn] }, F.deviceId)), "the grant withdrawn → the founder's device publishes again");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
