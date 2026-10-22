// 3510ee — the house's node hands a reader the channel key of an author who is
// away (src/app/lib/sender-key-ask.ts `askHouseNodesForSenderKeys`,
// node-sender-keys.ts `applyNodeSenderKey`; daemon/node-key-answer.js).
//
// The real member device (its Olm account, the founder-signed node grant, its
// sender-key store) asks for a missing key the way the channel line does; the
// author's own ask goes nowhere (the author is away). The node holds the
// author's key (as 3510co keeps it). Between them only the server is played.
// Measured:
//   1. the ask reaches the node too; the node answers over its Olm line; the
//      member stores the author's key and opens the author's post with it
//   2. a channel the asker does not read → no key; an author outside the
//      house → no key; another house → nothing
//   3. the app takes such a key only from the house's node with an active
//      grant, never for its own device
//
// Run: `npx tsx tests/node-key-answer.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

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
const { applyNodeSenderKey } = await import("../src/app/lib/node-sender-keys.ts");
const { askForMissingSenderKeys } = await import("../src/app/lib/sender-key-ask.ts");
const { loadReceivedSenderKey } = await import("../src/app/lib/sender-keys.ts");
const { encryptSpaceChatMessageWithKey, decryptSpaceChatMessage } = await import("../src/app/lib/space-chats.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createNodeSenderKeys } = await import("../daemon/node-sender-keys.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createNodeKeyAnswer } = await import("../daemon/node-key-answer.js");
const { createHandlers } = await import("../daemon/handlers.js");

// ── the member device (the founder's own here) and the author ───────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk }, null)).bundle);
const A = await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);
const STRANGER = await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-key-answer-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510ee";
const NODE = "node-KKKKKKKKKKKKKKKKKKKKKK";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const senderKeys = await createNodeSenderKeys({ store, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });
const onLine = [];
const memberLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
const keyAnswer = createNodeKeyAnswer({ senderKeys, houseState: house, memberLine });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, olmKinds: { sender_key_ask: (x) => keyAnswer.receive(x) } });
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

// ── the house ────────────────────────────────────────────────────────────────
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const entry = (deviceId, name, r) => ({ deviceId, displayName: name, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString() });
const OPEN = { id: "ch-open", name: "Allgemein", isGlobal: true, readRoles: [], writeRoles: ["founder", "guest"] };
const CLOSED = { id: "ch-closed", name: "Wache", readRoles: ["Wache"], writeRoles: ["Wache"] };
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", channels: [OPEN, CLOSED], rooms: [], removedMembers: [], nodeGrants: [grant],
  members: [entry(F.deviceId, "Fritz", "founder"), entry(A, "Anton", "guest")] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });

// The author's key as the node holds it (3510co); the author itself is away.
const KEY_OPEN = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const KEY_CLOSED = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const at = new Date().toISOString();
await senderKeys.receive({ sender: A, message: { spaceId: SPACE, channelId: OPEN.id, keyBase64: KEY_OPEN, generatedAt: at } });
await senderKeys.receive({ sender: A, message: { spaceId: SPACE, channelId: CLOSED.id, keyBase64: KEY_CLOSED, generatedAt: at } });
const post = await encryptSpaceChatMessageWithKey({ id: "p1", channelId: OPEN.id, authorId: A, authorName: "Anton", text: "Bin weg", timestamp: at }, KEY_OPEN);
ok((await decryptSpaceChatMessage(post)).result !== "decrypted", "setup: the member cannot open the author's post (no key)");

console.log("1. asked, the node answers");
const authorAsks = [];
await askForMissingSenderKeys({ space, channelId: OPEN.id, authorDeviceIds: [A], myDeviceId: F.deviceId, send: async (t) => { authorAsks.push(t); } });
const answer = onLine.find((f) => f.type === "node_olm_send" && f.target_device_id === F.deviceId);
ok(authorAsks.join() === A && !!answer, "the author is asked (no answer: away) — and the node too, which answers on its Olm line");
ok((await applyIncomingNodeOlm(relay(answer))) === "taken" && loadReceivedSenderKey(A, OPEN.id)?.keyBase64 === KEY_OPEN, "the member stores the author's key");
const opened = await decryptSpaceChatMessage(post);
ok(opened.result === "decrypted" && opened.msg.text === "Bin weg", "and opens the author's post with it");

console.log("2. what the node does not answer");
const before = onLine.length;
ok((await keyAnswer.receive({ sender: F.deviceId, message: { spaceId: SPACE, channelId: CLOSED.id, authorIds: [A] } })) === 0, "a channel the asker does not read → no key");
ok((await keyAnswer.receive({ sender: F.deviceId, message: { spaceId: SPACE, channelId: OPEN.id, authorIds: [STRANGER] } })) === 0, "an author outside the house → no key");
ok((await keyAnswer.receive({ sender: F.deviceId, message: { spaceId: "another-house", channelId: OPEN.id, authorIds: [A] } })) === 0, "another house → nothing");
ok((await keyAnswer.receive({ sender: STRANGER, message: { spaceId: SPACE, channelId: OPEN.id, authorIds: [A] } })) === 0, "a device outside the house asking → nothing");
ok(onLine.length === before, "no frame went on the line");

console.log("3. the app's side");
const ctx = { spaceId: SPACE, nodeId: NODE, myDeviceId: F.deviceId };
const k2 = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
ok(!(await applyNodeSenderKey({ channelId: OPEN.id, authorId: F.deviceId, keyBase64: k2 }, ctx)), "never for this device's own key");
ok(!(await applyNodeSenderKey({ channelId: OPEN.id, authorId: STRANGER, keyBase64: k2 }, ctx)), "never for an author outside the house");
const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
space = { ...space, nodeGrants: [grant, withdrawn] };
save();
ok(!(await applyNodeSenderKey({ channelId: OPEN.id, authorId: A, keyBase64: k2 }, ctx)) && loadReceivedSenderKey(A, OPEN.id)?.keyBase64 === KEY_OPEN,
  "grant withdrawn → a key from the node is not taken");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
