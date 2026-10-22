// 3510cq — the house's node in the house's MLS group (src/app/lib/node-mls.ts,
// mls/auto-switch.ts `nodes`, mls/member-device-resolution.ts; daemon/node-mls.js).
//
// The app side is the real one: the founder's own MLS group (group-manager),
// the reconcile with the house's nodes, the node's KeyPackage taken from its
// bundle only through the founder-signed grant, the Welcome sealed with Olm.
// The node side is the real daemon pieces: createNodeOlm, createHouseState,
// createNodeMls, createWelcomeTaker, createHandlers. Between them only the
// server is played: GET /space-nodes serves the node's bundle (with its signed
// KeyPackages), POST /space-node/olm hands the body to the node as the
// `node_olm` frame, and the `space-mls:` room copies each frame to the node as
// the relay does (a fake socket that answers the line's handshake).
// Measured:
//   1. the plan: a node's leaf goes when the node leaves the set, even while a
//      member's device list is missing; a member's does not
//   2. the founder's reconcile adds the node: KeyPackage from its checked
//      bundle, Welcome over its Olm line; the node joins (same epoch), and a
//      KeyPackage under a key the grant does not name is not taken
//   3. a Welcome from a member is refused by the node
//   4. the node follows a commit and opens an application message and an
//      MLS-mode channel post
//   5. grant withdrawn → the reconcile removes the node's leaf, the node
//      deletes its group state and cannot open the next post
//
// Run: `npx tsx tests/node-mls.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

// The MLS group store keeps its records in-line (`keyPath: 'key'`) with an
// index; the shared stand-in knows only out-of-line keys. This one knows both.
{
  const dbs = new Map();
  const later = (fn) => queueMicrotask(fn);
  const request = (fn) => { const r = {}; later(() => { r.result = fn(); r.onsuccess?.(); }); return r; };
  globalThis.indexedDB = {
    open(name) {
      const req = {};
      later(() => {
        let db = dbs.get(name);
        const fresh = !db;
        if (!db) { db = { stores: new Map() }; dbs.set(name, db); }
        const storeApi = (s) => ({
          put: (value, key) => request(() => { s.rows.set(s.keyPath ? value[s.keyPath] : key, value); }),
          get: (key) => request(() => s.rows.get(key)),
          delete: (key) => request(() => { s.rows.delete(key); }),
          getAll: () => request(() => [...s.rows.values()]),
          createIndex: () => {},
        });
        const ensure = (n, opts) => { if (!db.stores.has(n)) db.stores.set(n, { rows: new Map(), keyPath: opts?.keyPath ?? null }); return db.stores.get(n); };
        req.result = {
          objectStoreNames: { contains: (n) => db.stores.has(n) },
          createObjectStore: (n, opts) => storeApi(ensure(n, opts)),
          transaction: (n) => {
            const tx = { objectStore: (m) => storeApi(ensure(m ?? (Array.isArray(n) ? n[0] : n))) };
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
          },
          close() {},
        };
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase: (name) => request(() => { dbs.delete(name); }),
    databases: async () => [...dbs.keys()].map((name) => ({ name, version: 1 })),
  };
}

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { forgetNodeLists } = await import("../src/app/lib/node-sender-keys.ts");
const { forgetUsedNodeKeyPackages } = await import("../src/app/lib/node-mls.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { planMlsMembership } = await import("../src/app/lib/mls/member-device-resolution.ts");
const { reconcileMlsMembership } = await import("../src/app/lib/mls/auto-switch.ts");
const gm = await import("../src/app/lib/mls/group-manager.ts");
const kpm = await import("../src/app/lib/mls/key-package.ts");
const { bytesToBase64 } = await import("../src/app/lib/mls/group-store.ts");
const { encryptSpaceChatMessageMls } = await import("../src/app/lib/space-chats.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createHandlers } = await import("../daemon/handlers.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createNodeMls, createWelcomeTaker, canonicalNodeMlsKeyPackagesString } = await import("../daemon/node-mls.js");
const { importPrivateKey, signWithKey } = await import("../daemon/identity.js");

console.log("1. the plan");
const NODE = "node-MMMMMMMMMMMMMMMMMMMMMM";
const planned = planMlsMembership({
  myDeviceId: "F", currentLeaves: ["F", "A", "A2", NODE],
  resolution: { devices: ["F", "A"], pending: ["A"], complete: false },
});
ok(planned.stale.join() === NODE, `a node's leaf goes while a member's list is missing; the member's second device stays (${planned.stale.join()})`);
ok(planMlsMembership({ myDeviceId: "F", currentLeaves: ["F", NODE], resolution: { devices: ["F", NODE], pending: [], complete: true } }).stale.length === 0,
  "a node in the set keeps its leaf");

// ── the founder ──────────────────────────────────────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
const fKm = await initializeKeyManager(F.deviceId, { privateKeyJwk }, null);
saveLocalSignalBundle(fKm.bundle);
const M = { deviceId: await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk) };

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-mls-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510cq";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const nodeMls = await createNodeMls({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE });
const lines = [];
let welcomes = null;
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db),
  anchor: () => F.deviceId, onTaken: async () => { await welcomes?.retry(); } });
const welcomeResults = [];
welcomes = createWelcomeTaker({ nodeMls, houseState: house, log: (l) => lines.push(l) });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, nodeMls, olmKinds: {
  house_state: (x) => house.receive(x),
  mls_welcome: async (x) => { welcomeResults.push(await welcomes.receive(x)); },
} });

let bundleMls = null; // what the node's bundle carries on the server's row
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [],
      olm_bundle: { ...(await nodeOlm.bundle()), mls: bundleMls ?? await nodeMls.signedKeyPackages() } }] }) };
  }
  if (u.endsWith("/space-node/olm")) {
    const b = JSON.parse(init.body);
    await handlers.dispatch({ type: "node_olm", space_id: b.space_id, sender_device_id: b.sender_device_id, olm_message: b.olm_message,
      sender_public_key_jwk: b.sender_public_key_jwk, sender_bundle: b.sender_bundle });
    return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

// The `space-mls:` room as the relay plays it: the line's handshake, and each
// published frame copied to the node (`{ ...frame, room }`).
const roomFrames = [];
class FakeSocket {
  static OPEN = 1;
  constructor() {
    this.readyState = 0; this.listeners = new Map();
    setTimeout(() => { this.readyState = 1; this.emit("open", {}); this.message({ type: "auth_challenge", nonce: "n".repeat(32) }); }, 0);
  }
  addEventListener(t, f) { (this.listeners.get(t) ?? this.listeners.set(t, new Set()).get(t)).add(f); }
  removeEventListener(t, f) { this.listeners.get(t)?.delete(f); }
  emit(t, e) { for (const f of [...(this.listeners.get(t) ?? [])]) f(e); this[`on${t}`]?.(e); }
  message(obj) { this.emit("message", { data: JSON.stringify(obj) }); }
  send(text) {
    const m = JSON.parse(text);
    if (m.type === "auth") { setTimeout(() => this.message({ type: "auth_ok", proven: true, session_token: "t" }), 0); return; }
    if (m.type === "join") return;
    if (m.algo === "mls-rfc9420-v1") {
      const { ack, ...frame } = m;
      roomFrames.push(frame);
      void handlers.dispatch({ ...frame, room: `space-mls:${SPACE}` }).then(() => this.message({ type: "relay_accepted", ack }));
    }
  }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = FakeSocket;

// ── the house on MLS, the founder's group ───────────────────────────────────
const grant = await (async () => {
  localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
  return createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
})();
const members = [{ deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: new Date(Date.now() - 60_000).toISOString(), memberDevices: undefined }];
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", members, channels: [], rooms: [], removedMembers: [], nodeGrants: [grant], encryptionProtocol: "mls" };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();
const REG = 4242;
const [ownKp] = await kpm.generateKeyPackageBatch(F.deviceId, 1);
kpm.storePrivatePackages([ownKp]);
await gm.bootstrapGroup({ myDeviceId: F.deviceId, registrationId: REG, spaceId: SPACE, encodedKeyPackage: ownKp.encodedPublic });
ok(await gm.hasGroupForSpace(SPACE, REG), "setup: the founder holds the house's MLS group");

console.log("2. the reconcile adds the node");
// A KeyPackage list the grant's key did not sign is no KeyPackage.
const fake = await createNodeMls({ db: openDaemonStore(mkdtempSync(join(tmpdir(), "node-mls-fake-"))).db, identity: await loadOrCreateIdentity(mkdtempSync(join(tmpdir(), "node-mls-fid-"))), nodeId: NODE, spaceId: SPACE });
bundleMls = await fake.signedKeyPackages();
let r = await reconcileMlsMembership({ myDeviceId: F.deviceId, registrationId: REG, spaceId: SPACE, members, nodes: [NODE] });
ok(r.addedDevices !== 1 && !(await gm.listGroupMemberIdentities(SPACE, REG)).includes(NODE), `KeyPackages signed by another key → not added (${r.reason})`);
bundleMls = null; forgetNodeLists(); forgetUsedNodeKeyPackages();
// The Welcome arrives before the house state: it waits for it.
r = await reconcileMlsMembership({ myDeviceId: F.deviceId, registrationId: REG, spaceId: SPACE, members, nodes: [NODE] });
ok(r.addedDevices === 1 && (await gm.listGroupMemberIdentities(SPACE, REG)).includes(NODE), "the node's leaf is added with its checked KeyPackage");
ok(welcomeResults.at(-1)?.reason === "held" && !(await nodeMls.hasGroup()), "its Welcome came over the Olm line and waits for the house state");
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
ok(await nodeMls.hasGroup(), "with the house state from the founder, the node joins");
ok((await nodeMls.epoch()) === (await gm.getLocalEpoch(SPACE, REG)), "… in the founder's epoch");
const raw = store.db.prepare("SELECT sealed FROM node_mls").all().map((x) => x.sealed).join("");
ok(raw.length > 0 && !raw.includes("initPrivateKey") && !raw.includes(SPACE), "its group state and KeyPackages lie sealed");

console.log("3. a Welcome from a member");
const memberWelcome = await welcomes.receive({ sender: M.deviceId, message: { inner: { v: 1, spaceId: SPACE, welcome: "x", ownKeyPackage: "y", epoch: 1 } } });
ok(memberWelcome.reason === "not_from_founder", "refused: not from the founder's side");

console.log("4. the node reads the group");
const { messageBytes, epoch } = await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: REG, plaintext: "Hallo Gruppe" });
const app = await handlers.dispatch({ algo: "mls-rfc9420-v1", kind: "application", msg: bytesToBase64(messageBytes), epoch, senderRegistrationId: REG, senderDeviceId: F.deviceId, room: `space-mls:${SPACE}` });
ok(app === true, "an application message of the room reaches the node's MLS");
const opened = await nodeMls.handleBroadcast({ algo: "mls-rfc9420-v1", kind: "application",
  msg: bytesToBase64((await gm.encryptApplicationMessage({ spaceId: SPACE, registrationId: REG, plaintext: "Zweite" })).messageBytes) });
ok(opened?.kind === "application" && opened.plaintext === "Zweite", "the node opens an application message");
const post = await encryptSpaceChatMessageMls({ msg: { id: "p1", channelId: "ch-1", authorId: F.deviceId, authorName: "Fritz", text: "Hallo Knoten", timestamp: new Date().toISOString() }, spaceId: SPACE, registrationId: REG });
ok(!JSON.stringify(post).includes("Hallo Knoten") && (await nodeMls.openPost(post))?.text === "Hallo Knoten", "… and a channel post in MLS mode");

console.log("5. the grant is withdrawn");
const before = await nodeMls.epoch();
r = await reconcileMlsMembership({ myDeviceId: F.deviceId, registrationId: REG, spaceId: SPACE, members, nodes: [] });
ok(r.removedDevices === 1 && !(await gm.listGroupMemberIdentities(SPACE, REG)).includes(NODE), "the node is no longer in the set → its leaf is removed (epoch rotation)");
ok(roomFrames.at(-1)?.kind === "commit" && !(await nodeMls.hasGroup()), `the node got the remove commit and deleted its group state (epoch was ${before})`);
const after = await encryptSpaceChatMessageMls({ msg: { id: "p2", channelId: "ch-1", authorId: F.deviceId, authorName: "Fritz", text: "Ohne Knoten", timestamp: new Date().toISOString() }, spaceId: SPACE, registrationId: REG });
ok((await nodeMls.openPost(after)) === null, "the node cannot open the next post");
ok(store.db.prepare("SELECT COUNT(*) AS n FROM node_mls WHERE key = 'pool'").get().n === 1, "its KeyPackage pool (no group key) stays for a later grant");

// The signed string is the node key's (the server and members check the same).
const sig = await signWithKey(await importPrivateKey(nodeIdentity.privateKeyJwk), canonicalNodeMlsKeyPackagesString(NODE, ["a", "b"]));
ok(typeof sig === "string" && sig.length > 40, "the KeyPackage list is signed with the node key");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
