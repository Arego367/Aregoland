// 3510co — the house's node reads its channels: members hand it their channel
// keys over Olm, the node keeps them sealed and opens the posts it holds, and
// when its grant goes every member's key turns over away from it
// (src/app/lib/node-sender-keys.ts, sender-key-distribution.ts;
// daemon/node-sender-keys.js).
//
// The app side is the real one (key manager, a founder-signed house grant,
// `reconcileSpaceSenderKeys`), the node side the real daemon pieces
// (createNodeOlm, createNodeSenderKeys, createHandlers). Between them stands
// only the server's relay, played here: GET /space-nodes serves the node's
// bundle, POST /space-node/olm hands the body to the node's handler as the
// `node_olm` frame the server builds. Measured:
//   1. the node counts among the readers of EVERY channel — a restricted one
//      too — while the house's grant holds; not after it is withdrawn
//   2. the founder's keys reach the node over Olm (no Signal port) and are
//      kept sealed: the stored row holds no key in clear
//   3. the node opens a real channel post sealed with that key; a post under
//      a key it never got stays shut
//   4. a late, older key does not push a newer one out
//   5. grant withdrawn → the key the node held turns over; the new one does
//      not go to the node, and the node cannot open the next post
//
// Run: `npx tsx tests/node-sender-keys.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { houseNodeReaders, forgetNodeLists } = await import("../src/app/lib/node-sender-keys.ts");
const { reconcileSpaceSenderKeys, rotateOwnSenderKeysWhereReadersLeft } = await import("../src/app/lib/sender-key-distribution.ts");
const { loadOwnSenderKey } = await import("../src/app/lib/sender-keys.ts");
const { encryptSpaceChatMessageWithKey } = await import("../src/app/lib/space-chats.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createNodeSenderKeys } = await import("../daemon/node-sender-keys.js");
const { createHandlers } = await import("../daemon/handlers.js");

// ── the founder (the page identity) with an account key, so it signs grants ─
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const bob = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Bob", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(bob));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
const bobKm = await initializeKeyManager(bob.deviceId, { privateKeyJwk }, null);
ok(!!bobKm.bundle?.olm, "setup: the founder's device publishes Olm keys");
// As at app start (`manager.setSignalBundle`): the own bundle in its synchronous mirror.
(await import("../src/app/lib/signal/local-bundle-mirror.ts")).saveLocalSignalBundle(bobKm.bundle);

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-sender-keys-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510co";
const NODE = "node-DDDDDDDDDDDDDDDDDDDDDD";
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const keys = await createNodeSenderKeys({ store, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, olmKinds: { sender_key: (x) => keys.receive(x) } });
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };

// The server's two parts in play.
let toNode = 0;
let signalSends = 0;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle() }] }) };
  }
  if (u.endsWith("/space-node/olm")) {
    const b = JSON.parse(init.body);
    toNode++;
    await handlers.dispatch({ type: "node_olm", space_id: b.space_id, sender_device_id: b.sender_device_id, olm_message: b.olm_message,
      sender_public_key_jwk: b.sender_public_key_jwk, sender_bundle: b.sender_bundle });
    return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
  }
  if (u.endsWith("/space-sender-key-share")) signalSends++;
  return { ok: true, status: 200, json: async () => ({}) };
};

const grant = await createNodeGrant({ spaceId: SPACE, founderId: bob.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const OPEN = { id: "ch-open", isGlobal: true };
const ADMINS = { id: "ch-admins", readRoles: ["founder"] };
const members = [{ deviceId: bob.deviceId, role: "founder" }];
const setHouse = (grants) => localStorage.setItem("aregoland_spaces", JSON.stringify([{
  id: SPACE, founderId: bob.deviceId, name: "Haus", members, channels: [OPEN, ADMINS], rooms: [], nodeGrants: grants,
}]));
setHouse([grant]);

console.log("1. the node among the readers");
ok(houseNodeReaders({ id: SPACE, founderId: bob.deviceId, nodeGrants: [grant] }).join() === NODE, "an active grant of the current founder → the node reads");
const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: bob.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
ok(houseNodeReaders({ id: SPACE, founderId: bob.deviceId, nodeGrants: [grant, withdrawn] }).length === 0, "withdrawn → it does not");
ok(houseNodeReaders({ id: SPACE, founderId: "someone-else", nodeGrants: [grant] }).length === 0, "a grant of a former founder → it does not");

console.log("2. the founder's keys reach the node");
await reconcileSpaceSenderKeys({ myDeviceId: bob.deviceId, spaceId: SPACE, channels: [OPEN, ADMINS], members });
const ownOpen = loadOwnSenderKey(OPEN.id);
const ownAdmins = loadOwnSenderKey(ADMINS.id);
ok(toNode === 2 && signalSends === 0, `both channels' keys went over the node's Olm line (${toNode}), none over the Signal port`);
ok((await keys.keyFor(bob.deviceId, OPEN.id))?.keyBase64 === ownOpen.keyBase64, "the node holds the open channel's key");
ok((await keys.keyFor(bob.deviceId, ADMINS.id))?.keyBase64 === ownAdmins.keyBase64, "… and the restricted one's — it reads everything in the house");
ok(ownOpen.sharedWith?.includes(NODE), "the founder's key notes the node as a holder");
const raw = store.db.prepare("SELECT payload FROM sender_keys").all().map((r) => r.payload).join("");
ok(raw.length > 0 && !raw.includes(ownOpen.keyBase64) && !raw.includes(ownAdmins.keyBase64), "kept sealed: no key in clear on disk");

console.log("3. the node opens a post");
const msg = { id: "m1", channelId: OPEN.id, authorId: bob.deviceId, authorName: "Bob", text: "Hallo Haus", timestamp: new Date().toISOString() };
const wire = await encryptSpaceChatMessageWithKey(msg, ownOpen.keyBase64);
ok(!JSON.stringify(wire).includes("Hallo Haus"), "the wire carries no plaintext");
const opened = await keys.openPost(wire);
ok(opened?.text === "Hallo Haus", "the node opens the post with the key it holds");
const foreign = await encryptSpaceChatMessageWithKey({ ...msg, channelId: "ch-other" }, ownOpen.keyBase64);
ok(await keys.openPost(foreign) === null, "a post of a channel whose key it never got stays shut");

console.log("4. a late, older key");
const older = await keys.receive({ sender: bob.deviceId, message: { spaceId: SPACE, channelId: OPEN.id, keyBase64: "A".repeat(43) + "=", generatedAt: "2020-01-01T00:00:00.000Z" } });
ok(older === false && (await keys.keyFor(bob.deviceId, OPEN.id))?.keyBase64 === ownOpen.keyBase64, "does not push the newer one out");
ok(await keys.receive({ sender: bob.deviceId, message: { spaceId: "another-house", channelId: OPEN.id, keyBase64: "A".repeat(43) + "=", generatedAt: new Date().toISOString() } }) === false,
  "a key for another house is not taken");

console.log("5. the grant is withdrawn");
setHouse([grant, withdrawn]);
forgetNodeLists();
const before = toNode;
const rotated = await rotateOwnSenderKeysWhereReadersLeft({ myDeviceId: bob.deviceId, spaceId: SPACE, channels: [OPEN, ADMINS], members });
ok(rotated.includes(OPEN.id) && rotated.includes(ADMINS.id), "every key the node held turns over");
const fresh = loadOwnSenderKey(OPEN.id);
ok(fresh.keyBase64 !== ownOpen.keyBase64 && toNode === before && !fresh.sharedWith?.includes(NODE), "the new key does not go to the node");
const next = await encryptSpaceChatMessageWithKey({ ...msg, id: "m2", text: "Nur noch für uns" }, fresh.keyBase64);
ok(await keys.openPost(next) === null, "the node cannot open the next post");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
