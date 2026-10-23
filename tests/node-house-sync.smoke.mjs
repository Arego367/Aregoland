// 3510dm — the member's app takes a house sync from the house's node like one
// from the founder's side (src/app/lib/space-sync-admission.ts `house-node`,
// spaces-domain.ts `spaceSyncSenderAuthority` `houseNodeIds`,
// node-member-line.ts kind `house_sync` → the receive path a house sync takes,
// `houseSyncApplierFor` in own-house-mirror.ts).
//
// Real founder-signed grants (the app's createNodeGrant), the real daemon
// node writing over its Olm line (3510cy). Measured:
//   1. admission: the house's node with an active grant of the local founder
//      is admitted; withdrawn, another node, a grant of another founder → not
//   2. a first sync from the node: admitted only when the packet carries its
//      active grant signed by the founder this device asked; a tampered grant
//      or one of another founder → refused
//   3. authority: the node writes as the founder's side (its fields are
//      taken); without the grant it is nobody
//   4. the node's sync over its Olm line reaches the house-sync receive path
//      of the identity it was meant for, with the node as sender; one naming
//      another house does not; after the grant is withdrawn nothing is opened
//   1b. (3510gg) a known house that holds no grant for the node yet: the
//      packet's own grant, signed by the local founder, admits it; a tampered
//      one or one of another founder does not
//   4b. (3510gg) the same house: the node's message opens with the grant the
//      server's node list carries (signed by the founder); a withdrawn or a
//      missing one there → not opened
//
// Run: `npx tsx tests/node-house-sync.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { houseNodeReaders } = await import("../src/app/lib/node-sender-keys.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { applyIncomingNodeOlm } = await import("../src/app/lib/node-member-line.ts");
const { registerOwnHouseApplier } = await import("../src/app/lib/own-house-mirror.ts");
const { admitSpaceSync } = await import("../src/app/lib/space-sync-admission.ts");
const { spaceSyncSenderAuthority, spaceSyncSenderMay } = await import("../src/app/lib/spaces-domain.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");

// ── the founder's device (here also the receiving member device) ───────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk }, null)).bundle);
const OTHER = await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);
const ME = await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-house-sync-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510dm";
const NODE = "node-SSSSSSSSSSSSSSSSSSSSSS";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });
const onLine = [];
const line = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
let listGrant = null; // 3510gg: the grant the server's node list carries
globalThis.fetch = async (url) => {
  if (String(url).includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle(), ...(listGrant ? { grant: listGrant } : {}) }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });

// ── grants ───────────────────────────────────────────────────────────────────
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
const local = (grants) => ({ members: [{ deviceId: F.deviceId }], founderId: F.deviceId, nodeGrants: grants });
const admit = (over) => admitSpaceSync({ spaceId: SPACE, senderDeviceId: NODE, myDeviceId: ME, myAccountKeyJwk: null, localSpace: local([grant]),
  incomingMembers: [], hasOwnJoinIntent: false, now: Date.now(), ...over });
const tamper = (g) => ({ ...g, account_signature: g.account_signature.slice(0, -4) + (g.account_signature.endsWith("AAA=") ? "BBB=" : "AAA=") });

console.log("1. admission of a known house");
ok((await admit({})).reason === "house-node", "the house's node with an active grant of the local founder is admitted");
ok(!(await admit({ localSpace: local([grant, withdrawn]) })).ok, "withdrawn → not admitted");
ok(!(await admit({ senderDeviceId: "node-OTHEROTHEROTHEROTHER" })).ok, "another node → not admitted");
ok(!(await admit({ localSpace: { ...local([grant]), founderId: OTHER } })).ok, "a grant of a former founder → not admitted");

console.log("1b. a known house without the node's grant yet");
ok((await admit({ localSpace: local([]), incomingNodeGrants: [grant] })).reason === "house-node", "the packet's grant of the local founder admits it");
ok(!(await admit({ localSpace: local([]), incomingNodeGrants: [tamper(grant)] })).ok, "a tampered grant → refused");
ok(!(await admit({ localSpace: { ...local([]), founderId: OTHER }, incomingNodeGrants: [grant] })).ok, "a grant of another founder than the local one → refused");
ok(!(await admit({ localSpace: local([]), incomingNodeGrants: [grant, withdrawn] })).ok, "the packet's newest word is a withdrawal → refused");

console.log("2. a first sync from the node");
const first = (incoming) => admit({ localSpace: undefined, hasOwnJoinIntent: true, ownJoinFounderId: F.deviceId, incomingNodeGrants: incoming });
const r1 = await first([grant]);
ok(r1.ok && r1.reason === "house-node" && r1.anchoredFounderId === F.deviceId, "the packet carries its active grant of the founder I asked → admitted, anchored on that founder");
ok(!(await first([tamper(grant)])).ok, "a tampered grant → refused");
ok(!(await first([])).ok, "no grant in the packet → refused");
ok(!(await admit({ localSpace: undefined, hasOwnJoinIntent: true, ownJoinFounderId: OTHER, incomingNodeGrants: [grant] })).ok, "a grant of another founder than the one I asked → refused");
ok(!(await admit({ localSpace: undefined, hasOwnJoinIntent: false, incomingNodeGrants: [grant] })).ok, "no own join intent → refused");

console.log("3. authority");
const authOf = (houseNodeIds) => spaceSyncSenderAuthority({ members: [{ deviceId: F.deviceId, role: "founder", roles: ["founder"] }], customRoles: [], founderId: F.deviceId, senderDeviceId: NODE, myDeviceId: ME, houseNodeIds });
ok(authOf(houseNodeReaders({ id: SPACE, founderId: F.deviceId, nodeGrants: [grant] })).founder && spaceSyncSenderMay(authOf([NODE]), "identity"),
  "the node writes as the founder's side (the house's name is its to change)");
ok(!authOf(houseNodeReaders({ id: SPACE, founderId: F.deviceId, nodeGrants: [grant, withdrawn] })).founder && !spaceSyncSenderMay(authOf([]), "identity"),
  "without the grant it is nobody");

console.log("4. the node's sync over its Olm line");
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", channels: [], rooms: [], removedMembers: [], nodeGrants: [grant],
  members: [{ deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: new Date(Date.now() - 60_000).toISOString() }] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
const applied = [];
registerOwnHouseApplier(F.deviceId, (payload, spaceId, sender) => applied.push({ payload, spaceId, sender }));
const view = { ...houseStateForNode(space).state, name: "Haus vom Knoten" };
await line.sendTo(F.deviceId, { kind: "house_sync", state: view });
ok((await applyIncomingNodeOlm(relay(onLine.at(-1)))) === "taken" && applied.at(-1)?.sender === NODE && applied.at(-1).payload.name === "Haus vom Knoten" && applied.at(-1).spaceId === SPACE,
  "it reaches the house-sync receive path of this identity, with the node as sender");
await line.sendTo(F.deviceId, { kind: "house_sync", state: { ...view, space_id: "another-house" } });
const before = applied.length;
await applyIncomingNodeOlm(relay(onLine.at(-1)));
ok(applied.length === before, "a state naming another house is not handed on");
space = { ...space, nodeGrants: [grant, withdrawn] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
await line.sendTo(F.deviceId, { kind: "house_sync", state: view });
ok((await applyIncomingNodeOlm(relay(onLine.at(-1)))) === "not_house_node" && applied.length === before, "grant withdrawn → not opened, not applied");

console.log("4b. a house that holds no grant: the server's node list");
space = { ...space, nodeGrants: [] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
await line.sendTo(F.deviceId, { kind: "house_sync", state: view });
const unheld = onLine.at(-1);
ok((await applyIncomingNodeOlm(relay(unheld))) === "not_house_node", "no grant here, none in the list → not opened");
listGrant = withdrawn;
ok((await applyIncomingNodeOlm(relay(unheld))) === "not_house_node", "the list carries a withdrawal → not opened");
listGrant = tamper(grant);
ok((await applyIncomingNodeOlm(relay(unheld))) === "not_house_node", "the list carries a tampered grant → not opened");
listGrant = grant;
const before4b = applied.length;
ok((await applyIncomingNodeOlm(relay(unheld))) === "taken" && applied.length === before4b + 1 && applied.at(-1)?.sender === NODE,
  "the list carries the founder's grant → opened and handed on, the node as sender");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
