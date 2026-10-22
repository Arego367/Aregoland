// 3510de — the house's node hands new members the house cloud's folder keys
// (src/app/lib/node-folder-keys.ts; daemon/node-folder-keys.js) under the
// founder-signed folder policies of its house state.
//
// The real founder device (its Olm account, the founder-signed node grant and
// folder policy, its folder-key cache) hands the node its keys; the node
// holds them sealed on its disk and answers a member's catch-up request.
// Between them only the server is played. Measured:
//   1. the founder hands the node its keys; a non-founder's keys are not kept
//   2. a new member gets the open folder's key, the name key and a plain
//      member's key — NOT the key of a restricted folder it is not in; a holder
//      of the named role gets that one too; a device outside the house nothing
//   3. a founder-set key under a local restriction only (no signed policy)
//      is not handed on
//   4. end to end: the device's catch-up request reaches the node, the node
//      answers on its Olm line, the device caches the keys (setter trust kept);
//      a grant withdrawn → nothing taken from the node
//
// Run: `npx tsx tests/node-folder-keys.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;
const { installIndexedDbShim, resetIndexedDbShim } = await import("./indexeddb-shim.mjs");
installIndexedDbShim();

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { applyIncomingNodeOlm } = await import("../src/app/lib/node-member-line.ts");
const { shareFolderKeysToNodes, applyNodeFolderKeys, forgetHandedFolderKeys } = await import("../src/app/lib/node-folder-keys.ts");
const { requestSpaceCloudFolderKeys } = await import("../src/app/lib/space-cloud-folder-key-sync.ts");
const { cacheFolderKey, loadAllFolderKeyGenerationsForSpace } = await import("../src/app/lib/space-cloud-folder-key-cache.ts");
const { generateFolderKey } = await import("../src/app/lib/space-cloud-folder-key.ts");
const { createSignedFolderSharePolicy } = await import("../src/app/lib/space-cloud-folder-share-policy.ts");
const { createRoleGrant } = await import("../src/app/lib/space-role-signature.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createNodeFolderKeys } = await import("../daemon/node-folder-keys.js");
const { createHandlers } = await import("../daemon/handlers.js");

// ── the founder device, two members, a stranger ─────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk }, null)).bundle);
const newId = async () => deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);
const A = await newId();      // new member, guest
const W = await newId();      // member with role „Wache"
const STRANGER = await newId();

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-folder-keys-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510de";
const NODE = "node-FFFFFFFFFFFFFFFFFFFFFF";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });
const onLine = [];
const realLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
// Members other than this test's device: what the node would put on their line, in clear.
const toOthers = [];
const memberLine = { sendTo: async (t, m) => (t === F.deviceId ? realLine.sendTo(t, m) : (toOthers.push({ t, m }), { sent: true })) };
let clock = 1_000_000;
const folderKeys = await createNodeFolderKeys({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, houseState: house, memberLine, now: () => clock });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, olmKinds: {
  folder_keys: (x) => folderKeys.receive(x), folder_key_request: (x) => folderKeys.answer(x) } });
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle() }] }) };
  }
  if (u.endsWith("/space-node/olm")) {
    const b = JSON.parse(init.body);
    await handlers.dispatch({ type: "node_olm", space_id: b.space_id, sender_device_id: b.sender_device_id, olm_message: b.olm_message, sender_public_key_jwk: b.sender_public_key_jwk, sender_bundle: b.sender_bundle });
    return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });

// ── the house: an open folder, a restricted one (signed), a locally restricted one ─
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const policy = await createSignedFolderSharePolicy({ spaceId: SPACE, folderId: "f-wache", founderId: F.deviceId, mode: "restricted", roles: ["Wache"] });
const gW = await createRoleGrant({ spaceId: SPACE, targetDeviceId: W, roles: ["Wache"], now: Date.now() - 30_000 });
ok(!!policy && !!gW, "setup: the founder signs the restriction of folder f-wache to role Wache, and Wanda's role");
const entry = (deviceId, name, r, extra = {}) => ({ deviceId, displayName: name, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString(), ...extra });
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", channels: [], rooms: [], removedMembers: [], nodeGrants: [grant], folderSharePolicies: [policy],
  members: [entry(F.deviceId, "Fritz", "founder"), entry(A, "Anton", "guest"), entry(W, "Wanda", "Wache", { roleGrant: gW })] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();
// a marker on this device only, nothing signed: f-local
localStorage.setItem(`aregoland_space_folder_share:${SPACE}:f-local`, JSON.stringify({ mode: "restricted", roles: ["Wache"], memberDeviceIds: [], keyId: "", setAt: new Date().toISOString() }));
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
ok((await house.current())?.folderSharePolicies?.length === 1, "setup: the node holds the house with the signed policy");

const at = new Date().toISOString();
const keys = { open: generateFolderKey(), wache: generateFolderKey(), local: generateFolderKey(), names: generateFolderKey(), member: generateFolderKey() };
await cacheFolderKey({ spaceId: SPACE, folderId: "f-open", folderKey: keys.open, setBy: F.deviceId, setAt: at, trust: "authority" });
await cacheFolderKey({ spaceId: SPACE, folderId: "f-wache", folderKey: keys.wache, setBy: F.deviceId, setAt: at, trust: "authority" });
await cacheFolderKey({ spaceId: SPACE, folderId: "f-local", folderKey: keys.local, setBy: F.deviceId, setAt: at, trust: "authority" });
await cacheFolderKey({ spaceId: SPACE, folderId: "__space-names__", folderKey: keys.names, setBy: F.deviceId, setAt: at, trust: "authority" });
await cacheFolderKey({ spaceId: SPACE, folderId: "f-anton", folderKey: keys.member, setBy: A, setAt: at, trust: "member" });

console.log("1. the founder hands the node its keys");
ok((await shareFolderKeysToNodes(SPACE, F.deviceId)) === 5 && folderKeys.held().length === 5, "five generations go to the node, the node holds five");
ok((await shareFolderKeysToNodes(SPACE, F.deviceId)) === 0, "once per run — nothing again");
const b64 = (k) => Buffer.from(k.keyBytes).toString("base64");
const forged = { folderId: "f-open", keyId: "forged", keyBase64: b64(generateFolderKey()), setBy: A, setAt: at, trust: "authority" };
ok((await folderKeys.receive({ sender: A, message: { spaceId: SPACE, keys: [forged] } })) === 0 && folderKeys.held().length === 5, "keys from a member (not the founder's side) are not kept");
ok(!JSON.stringify(store.db.prepare("SELECT sealed FROM node_folder_keys").all()).includes(b64(keys.open)), "on the node's disk only sealed");

console.log("2. what a member's request gets");
const gotBy = async (dev) => {
  toOthers.length = 0;
  clock += 60_000;
  await folderKeys.answer({ sender: dev, message: { kind: "folder_key_request", spaceId: SPACE } });
  return new Set(toOthers.flatMap((x) => x.m.keys.map((k) => k.folderId)));
};
const forA = await gotBy(A);
ok(forA.has("f-open") && forA.has("__space-names__") && forA.has("f-anton"), "the new member gets the open folder's key, the name key and a member's key");
ok(!forA.has("f-wache"), "NOT the key of the restricted folder it is not in");
ok(!forA.has("f-local"), "nor a founder key under a restriction the node cannot see");
const forW = await gotBy(W);
ok(forW.has("f-wache") && !forW.has("f-local"), "the holder of the named role gets the restricted folder's key");
toOthers.length = 0;
await folderKeys.answer({ sender: W, message: { kind: "folder_key_request", spaceId: SPACE } });
ok(toOthers.length === 0, "asked again at once → no second answer");
ok((await gotBy(STRANGER)).size === 0, "a device outside the house gets nothing");

console.log("3. end to end on this device");
resetIndexedDbShim();
ok((await loadAllFolderKeyGenerationsForSpace(SPACE)).length === 0, "setup: this device lost its folder keys (as a new device)");
clock += 60_000;
onLine.length = 0;
await requestSpaceCloudFolderKeys(SPACE);
const answer = onLine.find((f) => f.type === "node_olm_send" && f.target_device_id === F.deviceId);
ok(!!answer, "the catch-up request reaches the node, which answers on its Olm line");
ok((await applyIncomingNodeOlm(relay(answer))) === "taken", "the device takes the answer");
await new Promise((r) => setTimeout(r, 20));
const gens = await loadAllFolderKeyGenerationsForSpace(SPACE);
const g = (f) => gens.find((x) => x.folderId === f);
ok(gens.length === 5 && b64(g("f-open").folderKey) === b64(keys.open), "all five keys are back on the device (the founder may hold them)");
ok(g("f-open").trust === "authority" && g("f-anton").trust === "member", "the setter's trust is kept: founder key authority, member key member");

const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
space = { ...space, nodeGrants: [grant, withdrawn] };
save();
const ctx = { spaceId: SPACE, nodeId: NODE, myDeviceId: F.deviceId };
ok((await applyNodeFolderKeys({ keys: [{ ...forged, folderId: "f-new" }] }, ctx)) === 0, "grant withdrawn → no key taken from the node");
forgetHandedFolderKeys();

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
