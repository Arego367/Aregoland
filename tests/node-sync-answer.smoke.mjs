// 3510dn — the node answers a member's sync request with that member's view
// of the house when no founder device is there (daemon/house-sync.js,
// handlers.js `node_sync_request`; server.js forwards the request to the
// node only then).
//
// Real app side (a member device with its Olm account and signed bundle, the
// founder-signed grant, the house-sync receive path), real daemon pieces
// (house state, view, member line). Measured:
//   1. a request is answered over the node's Olm line with exactly the
//      requester's view (house-view.js), and the member's app hands it to the
//      house-sync receive path with the node as sender
//   2. a stranger, a request for another house, a member whose bundle the
//      node lacks → nothing goes out
//   3. `sendToAll` hands every device of the house it can reach its view
//
// Run: `npx tsx tests/node-sync-answer.smoke.mjs`.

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
const { registerOwnHouseApplier } = await import("../src/app/lib/own-house-mirror.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createHouseSync } = await import("../daemon/house-sync.js");
const { memberViewOf } = await import("../daemon/house-view.js");
const { createHandlers } = await import("../daemon/handlers.js");

const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== undefined).map((k) => [k, x[k]])) : x));

// ── the member device (the founder's own here) ───────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk }, null)).bundle);
const G = await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk);

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-sync-answer-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510dn";
const NODE = "node-NNNNNNNNNNNNNNNNNNNNNN";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });
const onLine = [];
const memberLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
const houseSync = createHouseSync({ houseState: house, memberLine });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, houseSync });
globalThis.fetch = async (url) => {
  if (String(url).includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle() }] }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });

// ── the house ────────────────────────────────────────────────────────────────
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const entry = (deviceId, name, r) => ({ deviceId, displayName: name, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString() });
const space = { id: SPACE, founderId: F.deviceId, name: "Haus Sonne", channels: [{ id: "ch-1", name: "Allgemein", isGlobal: true }], rooms: [], removedMembers: [], nodeGrants: [grant],
  members: [entry(F.deviceId, "Fritz", "founder"), entry(G, "Gerda", "guest")] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
const applied = [];
registerOwnHouseApplier(F.deviceId, (payload, spaceId, sender) => applied.push({ payload, spaceId, sender }));

console.log("1. a request is answered with the requester's view");
await handlers.dispatch({ type: "node_sync_request", space_id: SPACE, requester_id: F.deviceId });
const frame = onLine.at(-1);
ok(frame?.type === "node_olm_send" && frame.target_device_id === F.deviceId, "the node answers on its Olm line, to the requester");
ok((await applyIncomingNodeOlm(relay(frame))) === "taken" && applied.at(-1)?.sender === NODE && applied.at(-1).payload.name === "Haus Sonne",
  "the member's app hands it to the house-sync receive path, the node as sender");
ok(canon(applied.at(-1).payload) === canon(memberViewOf(await house.current(), F.deviceId)), "it is exactly the requester's view (house-view.js)");

console.log("2. nothing goes out");
const before = onLine.length;
ok((await houseSync.answer({ space_id: SPACE, requester_id: "AC-STRANGER-000000000000" })).reason === "no_view", "a stranger of an unlisted house");
ok((await houseSync.answer({ space_id: "another-house", requester_id: F.deviceId })).reason === "wrong_house", "a request for another house");
ok((await houseSync.answer({ space_id: SPACE, requester_id: G })).reason === "no_keys", "a member whose bundle the node lacks (it cannot seal to it)");
ok(onLine.length === before, "and no frame went on the line");

console.log("3. to every device it can reach");
const n = await houseSync.sendToAll();
ok(n === 1 && onLine.at(-1)?.target_device_id === F.deviceId, `the devices with keys get their view (${n} of 2)`);

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
