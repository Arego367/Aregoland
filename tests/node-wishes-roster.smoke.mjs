// 3510cz — the node keeps its Wünsche member list from the house state it
// holds (daemon/wishes.js `wishRosterFromHouse`, `setHouseState`), and once it
// does, its Wünsche go to members over its Olm line (3510cy) — the app takes
// them there by the same rule as on the sealed path (src/app/lib/space-wishes.ts
// `applyNodeWishesMessage`, kind `space-wishes` in node-member-line.ts).
//
// The house is real: the founder's app signs a role matrix with a role that
// may moderate the Wünsche, a member's grant into it, the node's house grant
// and its Wünsche switch; the node takes the house state through
// daemon/house-state.js. Measured:
//   1. the list from the house state: founder, a member whose role carries
//      „Wünsche moderieren" moderates, a plain member does not; a delegate's
//      grant into that role would not (founder-only right, by its rule)
//   2. a founder's list push is no longer taken once the node holds the state
//   3. a member who joins shows in the list with the next house state — no
//      push from the founder needed
//   4. a record the node writes goes over the Olm line; the founder's app
//      opens it and keeps it; switched off, a further one is not taken
//
// Run: `npx tsx tests/node-wishes-roster.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const appRoles = await import("../src/app/lib/space-role-signature.ts");
const appMatrix = await import("../src/app/lib/space-role-matrix-signature.ts");
const { setWishNode, readWishRecords } = await import("../src/app/lib/space-wishes.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { applyIncomingNodeOlm } = await import("../src/app/lib/node-member-line.ts");
const { loadOrCreateIdentity, importPrivateKey } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createWishes, wishRosterFromHouse } = await import("../daemon/wishes.js");
const { sealFor } = await import("../daemon/wishes-crypto.js");

const id = async () => (await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk));

// ── the founder's device ─────────────────────────────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk }, null)).bundle);
const M = await id(); const P = await id(); const Q = await id();

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-wishes-roster-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510cz";
const NODE = "node-ZZZZZZZZZZZZZZZZZZZZZZ";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const onLine = [];
let wishes = null;
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db),
  anchor: () => F.deviceId, onTaken: async (st) => { wishes.setHouseState(st); } });
const memberLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
wishes = createWishes({ db: store.db, nodeId: NODE, spaceId: SPACE, privateKeyJwk: nodeIdentity.privateKeyJwk,
  signKey: await importPrivateKey(nodeIdentity.privateKeyJwk), send: () => true, memberLine });

globalThis.fetch = async (url) => {
  if (String(url).includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle() }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });
/** A packet from the founder to the node on the sealed Wünsche path (as the server stamps it). */
const fromFounder = async (payload) => wishes.handleFrame({ type: "node_wishes", space_id: SPACE, from: F.deviceId, from_founder: true,
  enc: await sealFor(NODE, nodeIdentity.publicKeyJwk, payload) });

// ── the house, signed by the founder ─────────────────────────────────────────
const t0 = Date.now();
const roles = [{ id: "r1", name: "Wache", color: "#0a0", permissions: { moderateWishes: true } }];
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const matrix = await appMatrix.createRoleMatrixGrant({ spaceId: SPACE, customRoles: roles, founderId: F.deviceId, updatedAt: t0 - 40_000 });
const grantM = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: M, roles: ["Wache"], now: t0 - 30_000 });
const nodeGrant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const entry = (deviceId, name, r, extra = {}) => ({ deviceId, displayName: name, role: r, roles: [r], joinedAt: new Date(t0 - 60_000).toISOString(), ...extra });
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", channels: [], rooms: [], removedMembers: [], nodeGrants: [nodeGrant],
  customRoles: roles, roleMatrix: matrix,
  members: [entry(F.deviceId, "Fritz", "founder"), entry(M, "Mia", "Wache", { roleGrant: grantM }), entry(P, "Paul", "member")] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();
ok([matrix, grantM, nodeGrant].every(Boolean), "setup: the founder signs the matrix, the role grant and the node's grant");

console.log("1. the list from the house state");
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
let list = wishes.list();
ok(wishes.status().rosterFrom === "house" && wishes.status().members === 3, "the node's list comes from the house state (3 members)");
ok(list.moderators.includes(F.deviceId) && list.moderators.includes(M) && !list.moderators.includes(P),
  "founder and the member whose role carries „Wünsche moderieren“ moderate; the plain member does not");
ok(list.names[M] === "Mia", "names as the house shows them");
const byDelegate = wishRosterFromHouse({ founderId: F.deviceId, customRoles: roles,
  members: [{ deviceId: M, roles: ["Wache"], roleGrant: { issuer_id: "someone" } }] });
ok(byDelegate[0].moderator === false, "a delegate's grant into that role does not make a moderator (founder-only right)");

console.log("2. the founder's push");
await fromFounder({ kind: "space-wishes", op: "roster", space_id: SPACE, founder_id: F.deviceId, ts: new Date().toISOString(),
  members: [{ member_id: F.deviceId, name: "Fritz", founder: true, moderator: true, devices: [] }] });
ok(wishes.status().members === 3, "a list pushed by the founder is not taken once the node holds the house state");

console.log("3. a member joins");
space = { ...space, members: [...space.members, entry(Q, "Quinn", "member", { joinedAt: new Date().toISOString() })] };
save();
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
ok(wishes.status().members === 4 && wishes.list().names[Q] === "Quinn", "the new member is on the list with the next house state");

console.log("4. the node writes, over its Olm line");
ok((await setWishNode(SPACE, { nodeId: NODE, nodeKeyJwk: nodeKey, label: "Haus-Server", moderates: true })).ok, "setup: the founder lets the node moderate");
await fromFounder({ kind: "space-wishes", op: "snapshot", space_id: SPACE, records: { node: readWishRecords("node", SPACE) }, ts: new Date().toISOString() });
ok(wishes.status().moderating, "the node has its Wünsche grant");
const before = onLine.length;
const w = await wishes.write("hide", { targetId: "w1", targetKind: "wish", hidden: true, reason: "Spam" });
const toF = onLine.slice(before).find((f) => f.target_device_id === F.deviceId);
ok(w.ok && w.sent >= 1 && toF?.type === "node_olm_send", "the node's record goes on its Olm line (to the devices it has keys for)");
ok((await applyIncomingNodeOlm(relay(toF))) === "taken" && readWishRecords("hide", SPACE).some((r) => r.byId === NODE),
  "the founder's app opens it and keeps the node's record");
// A second record the node signs while it still may — delivered only after the switch-off.
const mark = onLine.length;
const w2 = await wishes.write("hide", { targetId: "w2", targetKind: "wish", hidden: true, reason: "Spam" });
const toF2 = onLine.slice(mark).find((f) => f.target_device_id === F.deviceId);
ok(w2.ok && !!toF2, "setup: a second genuine record of the node is on the line");
ok((await setWishNode(SPACE, { nodeId: NODE, nodeKeyJwk: nodeKey, label: "Haus-Server", moderates: false })).ok, "the founder switches the node off");
await applyIncomingNodeOlm(relay(toF2));
ok(!readWishRecords("hide", SPACE).some((r) => r.targetId === "w2"), "switched off, the node's further record is not taken");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
