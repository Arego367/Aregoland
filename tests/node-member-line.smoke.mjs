// 3510cy — the house's node writes to member devices over Olm
// (daemon/node-member-line.js, node-olm.js `encrypt`, house-state.js `olmKeys`;
// src/app/lib/node-member-line.ts, olm/sessions.ts `trustedKey`).
//
// The app side is the real one (a house member's device with its own Olm
// account and signed bundle, a founder-signed grant for the node), the node
// side the real daemon pieces. Between them only the server is played: the
// node list (GET /space-nodes) serves the node's bundle, and a `node_olm_send`
// on the node's line becomes the server's `node_olm_from` frame. Measured:
//   1. the node holds the member's Olm keys from the house state, checked —
//      a bundle with a broken signature gives none
//   2. the node writes, the member opens: a first (pre-key) message and the
//      next one, each handed to the handler of its kind
//   3. not to a device outside the house; a message sealed by another Olm
//      account under the node's name is not opened; a bundle the grant's key
//      did not sign gives no key; a message naming another house is dropped
//   4. grant withdrawn → nothing the node sends is opened
//
// Run: `npx tsx tests/node-member-line.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { forgetNodeLists } = await import("../src/app/lib/node-sender-keys.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { applyIncomingNodeOlm, onNodeMessage } = await import("../src/app/lib/node-member-line.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");

// ── the member device (here the founder's own: a member device like any) ────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
const fKm = await initializeKeyManager(F.deviceId, { privateKeyJwk }, null);
saveLocalSignalBundle(fKm.bundle);
ok(!!fKm.bundle?.olm, "setup: the member device publishes Olm keys");

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-member-line-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510cy";
const NODE = "node-YYYYYYYYYYYYYYYYYYYYYY";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });
const onLine = [];
const line = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });

// A second Olm account that claims to be the node (the server lying).
const fakeDir = mkdtempSync(join(tmpdir(), "node-member-line-fake-"));
const fakeStore = openDaemonStore(fakeDir);
const fakeIdentity = await loadOrCreateIdentity(fakeDir);
const fakeOlm = await createNodeOlm({ db: fakeStore.db, identity: fakeIdentity, nodeId: NODE });

let servedBundle = null;
globalThis.fetch = async (url) => {
  if (String(url).includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: servedBundle ?? await nodeOlm.bundle() }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
/** The server's part: the node's frame becomes `node_olm_from`, node and house stamped. */
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });

const got = [];
onNodeMessage("probe", (msg, ctx) => { got.push({ msg, ctx }); });

// ── the house ────────────────────────────────────────────────────────────────
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", channels: [], rooms: [], removedMembers: [], nodeGrants: [grant],
  members: [{ deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: new Date(Date.now() - 60_000).toISOString() }] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();

console.log("1. the member's Olm keys at the node");
const broken = houseStateForNode(space);
const entry = broken.state.members.find((m) => m.deviceId === F.deviceId);
ok(!!entry?.signalBundle?.bundle?.olm, "setup: the house state carries the member's own bundle");
// 3534g: the v2 bundle has one account signature over all of it — a swapped fallback key breaks it.
entry.signalBundle = { ...entry.signalBundle, bundle: { ...entry.signalBundle.bundle, olm: { ...entry.signalBundle.bundle.olm, fallbackKey: entry.signalBundle.bundle.olm.identityKey } } };
await house.receive({ sender: F.deviceId, message: broken });
ok((await house.current())?.olmKeys?.[F.deviceId] === undefined, "a bundle whose signature does not hold gives no keys");
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
ok((await house.current())?.olmKeys?.[F.deviceId]?.identityKey === fKm.bundle.olm.identityKey, "the checked bundle's Olm keys are kept");

console.log("3a. not opened");
// Before any real message: one sealed by another account under the node's name.
const fakeKeys = (await house.current()).olmKeys[F.deviceId];
const fakeSealed = await fakeOlm.encrypt(F.deviceId, new TextEncoder().encode(JSON.stringify({ kind: "probe", spaceId: SPACE, n: 0 })), fakeKeys);
const fakeFrame = { type: "node_olm_from", space_id: SPACE, node_id: NODE, target_device_id: F.deviceId,
  olm_message: { type: fakeSealed.type, body: Buffer.from(fakeSealed.body).toString("base64") } };
ok((await applyIncomingNodeOlm(fakeFrame)) === "not_opened" && got.length === 0, "a message from another Olm account under the node's name is not opened");
servedBundle = await fakeOlm.bundle(); forgetNodeLists();
ok((await applyIncomingNodeOlm(fakeFrame)) === "no_bundle", "a bundle the grant's key did not sign gives no key");
servedBundle = null; forgetNodeLists();
ok((await line.sendTo("AC-STRANGER-000000000000", { kind: "probe" })).reason === "not_in_house", "the node does not write to a device outside the house");

console.log("2. the node writes, the member opens");
const r1 = await line.sendTo(F.deviceId, { kind: "probe", n: 1 });
const f1 = onLine.at(-1);
ok(r1.sent && f1?.type === "node_olm_send" && f1.target_device_id === F.deviceId && f1.olm_message.type === 0, "a first (pre-key) message goes on the node's line");
ok(!JSON.stringify(f1).includes('"n":1'), "sealed: nothing of the content on the line");
ok((await applyIncomingNodeOlm(relay(f1))) === "taken" && got.at(-1)?.msg.n === 1 && got.at(-1).ctx.nodeId === NODE, "the member opens it and its handler gets it");
await line.sendTo(F.deviceId, { kind: "probe", n: 2 });
ok((await applyIncomingNodeOlm(relay(onLine.at(-1)))) === "taken" && got.at(-1)?.msg.n === 2, "the next one follows on the session");
await line.sendTo(F.deviceId, { kind: "nobody-handles" });
ok((await applyIncomingNodeOlm(relay(onLine.at(-1)))) === "no_handler", "a kind nobody handles is dropped");

console.log("3b. another house");
const sealedOther = await nodeOlm.encrypt(F.deviceId, new TextEncoder().encode(JSON.stringify({ kind: "probe", spaceId: "another-house", n: 3 })));
ok((await applyIncomingNodeOlm({ ...relay(onLine.at(-1)), olm_message: { type: sealedOther.type, body: Buffer.from(sealedOther.body).toString("base64") } })) === "wrong_house",
  "content naming another house is dropped");

console.log("4. the grant is withdrawn");
const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
space = { ...space, nodeGrants: [grant, withdrawn] };
save();
await line.sendTo(F.deviceId, { kind: "probe", n: 4 });
ok((await applyIncomingNodeOlm(relay(onLine.at(-1)))) === "not_house_node" && got.at(-1)?.msg.n === 2, "nothing the node sends is opened any more");

store.close(); fakeStore.close();
rmSync(dir, { recursive: true, force: true }); rmSync(fakeDir, { recursive: true, force: true });
finish();
