// 3510dd — the house's node commits the house group's MLS membership while
// no founder device is online (daemon/node-mls-committer.js, node-mls.js
// `commitMembership`; the app's side src/app/lib/node-mls.ts
// `offerKeyPackageToHouseNodes` / `takeNodeWelcome`; the server's in
// signaling-server/node-olm-relay.smoke.mjs 3i).
//
// Real founder group (group-manager), real newcomer device (its Signal store,
// its KeyPackage, its join), real daemon pieces; the server is played (its
// founder-online answer with the room's newest epoch, the broadcast). Measured:
//   1. the node's membership plan is the app's (planMlsMembership & co.)
//   2. a member joins while the founder is away: its device hands the node a
//      KeyPackage, the node adds it — commit into the room, Welcome over its
//      line —, the newcomer's app joins in the node's epoch, the founder's group
//      takes the commit
//   3. a member leaves: the node removes its leaf, the founder's group follows
//   4. single writer: a founder device online, or a room ahead of the node →
//      the node commits nothing; also with the server knowing no epoch when the
//      node saw a newer commit it could not apply (3510eu)
//   5. a KeyPackage naming another device, one from outside the house → not kept
//
// Run: `npx tsx tests/node-mls-committer.smoke.mjs`.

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

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair, signData } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { forgetNodeLists } = await import("../src/app/lib/node-sender-keys.ts");
const { offerKeyPackageToHouseNodes, forgetKeyPackageOffers } = await import("../src/app/lib/node-mls.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle, loadLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { ownBundleOffer } = await import("../src/app/lib/space-bundle-exchange.ts");
const { applyIncomingNodeOlm } = await import("../src/app/lib/node-member-line.ts");
const appPlan = await import("../src/app/lib/mls/member-device-resolution.ts");
const gm = await import("../src/app/lib/mls/group-manager.ts");
const kpm = await import("../src/app/lib/mls/key-package.ts");
const { bytesToBase64 } = await import("../src/app/lib/mls/group-store.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createHandlers } = await import("../daemon/handlers.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createNodeMls, createWelcomeTaker } = await import("../daemon/node-mls.js");
const node = await import("../daemon/node-mls-committer.js");

console.log("1. the node's plan is the app's");
const cases = [
  { members: [{ deviceId: "F", memberDevices: { devices: [{ deviceId: "F2" }] } }, { deviceId: "A" }], leaves: ["F", "B", "node-AAAAAAAAAA"], nodes: [] },
  { members: [{ deviceId: "F", memberDevices: { devices: [] } }, { deviceId: "A", memberDevices: { devices: [] } }], leaves: ["F", "B", "X"], nodes: ["node-BBBBBBBBBB"] },
];
for (const c of cases) {
  const a = appPlan.planMlsMembership({ myDeviceId: "F", resolution: appPlan.withHouseNodes(appPlan.resolveSpaceMemberDevices(c.members), c.nodes), currentLeaves: c.leaves });
  const n = node.planMlsMembership({ myDeviceId: "F", resolution: node.withHouseNodes(node.resolveSpaceMemberDevices(c.members), c.nodes), currentLeaves: c.leaves });
  ok(JSON.stringify(a) === JSON.stringify(n), `the same plan (${JSON.stringify(n)})`);
}

// ── people: identity key, account key, a signed (empty) device list ─────────
const device = async (name) => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]));
  const account = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: name, publicKeyJwk, privateKeyJwk, account, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
};
const SPACE = "space-3510dd";
const pub = (j) => ({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
async function deviceList(d) {
  const cert = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
    await crypto.subtle.importKey("jwk", d.privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]),
    new TextEncoder().encode("aregoland-account-key-cert:v1:" + JSON.stringify(pub(d.account.publicKeyJwk))))).toString("base64");
  const issuedAt = new Date(Date.now() - 30_000).toISOString();
  const canonical = "aregoland-space-member-devices:v2:" + JSON.stringify({ spaceId: SPACE, memberId: d.deviceId, devices: [], issuedAt });
  return { devices: [], issuedAt, identityPublicKeyJwk: d.publicKeyJwk, accountKeyJwk: d.account.publicKeyJwk, accountKeyCert: cert,
    sig: await signData({ keyType: "jwk", privateKeyJwk: d.account.privateKeyJwk }, canonical) };
}
const asDevice = (d) => { localStorage.setItem("aregoland_identity", JSON.stringify(d)); forgetNodeLists(); };
const F = await device("Fritz");
const A = await device("Anna");   // joins while the founder is away
const B = await device("Bert");   // leaves while the founder is away
const X = await device("Xaver");  // outside
// One process plays several devices: the page's Olm store is the last device
// set up — the newcomer's, the one device here that writes to the node.
asDevice(F);
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: F.account.publicKeyJwk, privateKeyJwk: F.account.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk: F.privateKeyJwk }, null)).bundle);
const offers = {};
for (const d of [B, A]) {
  asDevice(d);
  saveLocalSignalBundle((await initializeKeyManager(d.deviceId, { privateKeyJwk: d.privateKeyJwk }, null)).bundle);
  offers[d.deviceId] = ownBundleOffer({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk }, loadLocalSignalBundle(d.deviceId));
}
asDevice(F);
const lists = { F: await deviceList(F), A: await deviceList(A), B: await deviceList(B) };

// ── the node ─────────────────────────────────────────────────────────────────
const NODE = "node-DDDDDDDDDDDDDDDDDDDDDD";
const dir = mkdtempSync(join(tmpdir(), "node-mls-committer-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const nodeMls = await createNodeMls({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE });
let welcomes = null;
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db),
  anchor: () => F.deviceId, onTaken: async () => { await welcomes?.retry(); } });
welcomes = createWelcomeTaker({ nodeMls, houseState: house });
const onLine = [];
const memberLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
// The server as the node meets it: whether a founder device is online, the room's newest epoch, the broadcast.
const server = { founderOnline: false, epoch: null, broadcasts: [] };
let handlers = null;
const nodeSend = (f) => {
  if (f.type === "node_founder_online_ask") {
    setTimeout(() => void handlers.dispatch({ type: "node_founder_online", ask_id: f.ask_id, online: server.founderOnline, ...(server.epoch !== null ? { mls_epoch: server.epoch } : {}) }), 0);
    return true;
  }
  if (f.type === "node_mls_broadcast") { server.broadcasts.push(f.message); return true; }
  return false;
};
const committer = node.createNodeMlsCommitter({ nodeMls, houseState: house, memberLine, nodeId: NODE, spaceId: SPACE, send: nodeSend });
handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, nodeMls, mlsCommitter: committer, olmKinds: {
  house_state: (x) => house.receive(x),
  mls_welcome: (x) => welcomes.receive(x),
  mls_keypackage: (x) => committer.receiveKeyPackage(x),
} });
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [],
      olm_bundle: { ...(await nodeOlm.bundle()), mls: await nodeMls.signedKeyPackages() } }] }) };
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
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });

// ── the house on MLS: founder and Bert in the group, the node joined ────────
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const entry = (d, r) => ({ deviceId: d.deviceId, displayName: d.displayName, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString(), memberDevices: lists[d.displayName[0]],
  ...(offers[d.deviceId] ? { signalBundle: offers[d.deviceId] } : {}) });
let space = { id: SPACE, founderId: F.deviceId, name: "Haus", members: [entry(F, "founder"), entry(B, "guest")], channels: [], rooms: [], removedMembers: [], nodeGrants: [grant], encryptionProtocol: "mls" };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();
const REG = 5151;
const [ownKp] = await kpm.generateKeyPackageBatch(F.deviceId, 1);
kpm.storePrivatePackages([ownKp]);
await gm.bootstrapGroup({ myDeviceId: F.deviceId, registrationId: REG, spaceId: SPACE, encodedKeyPackage: ownKp.encodedPublic });
const [bKp] = await kpm.generateKeyPackageBatch(B.deviceId, 1);
await gm.commitAddMembers({ spaceId: SPACE, registrationId: REG, addKeyPackages: [bKp.encodedPublic] });
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
// The founder adds the node (3510cq's path, proven in tests/node-mls.smoke.mjs; here directly).
const nodeKp = (await nodeMls.signedKeyPackages()).keyPackages[0];
const addNode = await gm.commitAddMembers({ spaceId: SPACE, registrationId: REG, addKeyPackages: [nodeKp] });
await welcomes.receive({ sender: F.deviceId, message: { inner: { v: 1, spaceId: SPACE, welcome: bytesToBase64(addNode.welcomeBytes), ownKeyPackage: nodeKp, epoch: addNode.newEpoch } } });
ok(await nodeMls.hasGroup() && (await nodeMls.epoch()) === (await gm.getLocalEpoch(SPACE, REG)), "setup: the founder added the node, it joined in the founder's epoch");
const founderApplies = async (m) => gm.applyIncomingCommit({ spaceId: SPACE, registrationId: REG, encodedMessage: m.msg });

console.log("2. a member joins while the founder is away");
space = { ...space, members: [...space.members, entry(A, "guest")] };
save();
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
ok((await committer.reconcile()).reason === "consistent", "without a KeyPackage of the newcomer the node commits nothing");
asDevice(A);
const sentBefore = server.broadcasts.length;
ok((await offerKeyPackageToHouseNodes(SPACE, A.deviceId)) === 1, "the newcomer's device (no group state yet) hands the node a KeyPackage over its line");
await committer.reconcile(); // the KeyPackage started one; this waits for it (or finds nothing left)
const commit1 = server.broadcasts.at(-1);
ok(server.broadcasts.length === sentBefore + 1 && (await nodeMls.leafIds()).includes(A.deviceId), "the node adds it — one commit, no founder device online (no epoch known anywhere, the node current → it commits)");
ok(commit1?.kind === "commit" && commit1.senderDeviceId === NODE && commit1.epoch === (await nodeMls.epoch()), "its commit goes into the house's room, the node as sender");
const toA = onLine.filter((f) => f.type === "node_olm_send" && f.target_device_id === A.deviceId);
ok(toA.length >= 1, "the Welcome goes to the newcomer over the node's line");
for (const f of toA) await applyIncomingNodeOlm(relay(f));
const signal = await import("../src/app/lib/signal/index.ts");
const { hausSignalScope } = await import("../src/app/lib/identities/haus-identity.ts");
const regA = (await signal.initializeSignal(hausSignalScope(SPACE))).registrationId;
ok(await gm.hasGroupForSpace(SPACE, regA) && (await gm.getLocalEpoch(SPACE, regA)) === commit1.epoch, "the newcomer's app joins from it, in the node's epoch");
ok((await offerKeyPackageToHouseNodes(SPACE, A.deviceId, Date.now() + 60 * 60_000)) === 0, "in the group, it offers no KeyPackage any more");
asDevice(F);
ok((await founderApplies(commit1))?.epoch === commit1.epoch && (await gm.listGroupMemberIdentities(SPACE, REG)).includes(A.deviceId), "the founder's group takes the node's commit");

console.log("3. a member leaves while the founder is away");
space = { ...space, members: space.members.filter((m) => m.deviceId !== B.deviceId), removedMembers: [{ deviceId: B.deviceId, removedAt: new Date().toISOString() }] };
save();
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
const r2 = await committer.reconcile();
ok(r2.committed && r2.removed === 1 && !(await nodeMls.leafIds()).includes(B.deviceId), "the node takes the leaver's leaf out");
ok((await founderApplies(server.broadcasts.at(-1)))?.epoch === r2.epoch && !(await gm.listGroupMemberIdentities(SPACE, REG)).includes(B.deviceId), "the founder's group follows");

console.log("4. single writer");
const [cKp] = await kpm.generateKeyPackageBatch(B.deviceId, 1);
await new Promise((r) => setTimeout(r, 5));
space = { ...space, members: [...space.members, { ...entry(B, "guest"), joinedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }], removedMembers: [] };
save();
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
await nodeMls.setMemberKeyPackage(B.deviceId, cKp.encodedPublic);
server.founderOnline = true;
const before = server.broadcasts.length;
const rOnline = await committer.reconcile();
ok(rOnline.reason === "founder_online" && server.broadcasts.length === before, `a founder device online → the node commits nothing (${rOnline.reason})`);
server.founderOnline = false;
server.epoch = (await nodeMls.epoch()) + 2;
ok((await committer.reconcile()).reason === "behind" && server.broadcasts.length === before, "the room saw a newer commit than the node holds → the node commits nothing");
server.epoch = null;
// 3510eu: the server knows no epoch (no commit relayed yet), but the node saw a newer commit it could not apply.
await handlers.dispatch({ algo: "mls-rfc9420-v1", kind: "commit", msg: "Tk9QRQ==", epoch: (await nodeMls.epoch()) + 3, senderRegistrationId: 9, senderDeviceId: B.deviceId, room: `space-mls:${SPACE}` });
const rSeen = await committer.reconcile();
ok(rSeen.reason === "behind" && server.broadcasts.length === before, `the node behind, the server without an epoch → the node commits nothing (${rSeen.reason})`);

console.log("5. KeyPackages");
const [aOther] = await kpm.generateKeyPackageBatch(A.deviceId, 1);
ok(!(await committer.receiveKeyPackage({ sender: B.deviceId, message: { spaceId: SPACE, keyPackage: aOther.encodedPublic } })), "a KeyPackage naming another device → not kept");
const [xKp] = await kpm.generateKeyPackageBatch(X.deviceId, 1);
ok(!(await committer.receiveKeyPackage({ sender: X.deviceId, message: { spaceId: SPACE, keyPackage: xKp.encodedPublic } })), "from a device outside the house → not kept");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
