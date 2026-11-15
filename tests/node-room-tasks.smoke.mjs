// 3510ef — the house's node keeps the house's tasks for members who were away
// (daemon/node-room-tasks.js, src/app/lib/node-room-tasks.ts).
//
// Real app devices — the founder (its signed grants), an assignee, a member
// who was away (its own keys and signed bundle, its task store) — and the
// real daemon pieces (house state, member line, house sync, room tasks).
// Between them only the server is played. Measured:
//   1. the node keeps a change under the members' own rules: a founder's new
//      task yes, a plain member's new task no; an assignee's status yes, its
//      title edit no; a removal by the founder; a comment by its author, not
//      one in another member's name; a device outside the house nothing
//   2. kept sealed, nothing readable in its table
//   3. the member who was away asks for the house: it gets the house and the
//      tasks — a restricted proof stripped for it, kept for the assignee —
//      the removal and the comment, and its app takes them through its own
//      receive rules; a device outside the house gets nothing
//   4. the app refuses them from a node whose grant was withdrawn, and when
//      the device is not in the house
//
// Run: `npx tsx tests/node-room-tasks.smoke.mjs`.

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
const { saveLocalSignalBundle, loadLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { ownBundleOffer } = await import("../src/app/lib/space-bundle-exchange.ts");
const { applyIncomingNodeOlm } = await import("../src/app/lib/node-member-line.ts");
const { registerOwnHouseApplier } = await import("../src/app/lib/own-house-mirror.ts");
const { forgetNodeLists } = await import("../src/app/lib/node-sender-keys.ts");
const { handRoomTaskToNodes, applyNodeRoomTasks } = await import("../src/app/lib/node-room-tasks.ts");
const { loadRoomTasks, loadRoomTaskComments, isRoomTaskTombstoned } = await import("../src/app/lib/room-tasks.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createHouseSync } = await import("../daemon/house-sync.js");
const { createNodeRoomTasks } = await import("../daemon/node-room-tasks.js");
const { createHandlers } = await import("../daemon/handlers.js");

const device = async (name) => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]));
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: name, publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
};
const asDevice = (d) => { localStorage.setItem("aregoland_identity", JSON.stringify(d)); forgetNodeLists(); };
const withBundle = async (d) => {
  asDevice(d);
  saveLocalSignalBundle((await initializeKeyManager(d.deviceId, { privateKeyJwk: d.privateKeyJwk }, null)).bundle);
  return ownBundleOffer({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk }, loadLocalSignalBundle(d.deviceId));
};
const F = await device("Fritz");
const A = await device("Anna");   // assignee
const M = await device("Mia");    // was away
const G = await device("Gerd");   // plain member
const X = await device("Xaver");  // outside
const offerA = await withBundle(A);
const offerM = await withBundle(M);
const offerG = await withBundle(G);
asDevice(F);
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
await withBundle(F);

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-room-tasks-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510ef";
const NODE = "node-TTTTTTTTTTTTTTTTTTTTTT";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });
const onLine = [];
const memberLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
const roomTasks = await createNodeRoomTasks({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, houseState: house, memberLine });
const houseSync = createHouseSync({ houseState: house, memberLine, afterAnswer: (id) => roomTasks.sendTo(id) });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, houseSync, olmKinds: { room_task: (x) => roomTasks.receive(x) } });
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

localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const entry = (d, r, extra = {}) => ({ deviceId: d.deviceId, displayName: d.displayName, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString(), ...extra });
let space = { id: SPACE, founderId: F.deviceId, name: "Haus Sonne", channels: [], rooms: [], removedMembers: [], nodeGrants: [grant],
  members: [entry(F, "founder"), entry(A, "guest", { signalBundle: offerA }), entry(M, "guest", { signalBundle: offerM }), entry(G, "guest", { signalBundle: offerG })] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();
ok((await house.receive({ sender: F.deviceId, message: houseStateForNode(space) })).ok, "setup: the node holds the house");

const t0 = new Date(Date.now() - 10_000).toISOString();
const task = (id, extra = {}) => ({ id, spaceId: SPACE, title: `Aufgabe ${id}`, assignedTo: [A.deviceId], status: "open", createdBy: F.deviceId, createdAt: t0, updatedAt: t0, ...extra });
const proof = { id: "att1", s3Key: `room-task-attachments/${SPACE}/att1`, fileName: "beweis.jpg", mimeType: "image/jpeg", size: 1234, keyB64: "a2V5", ivB64: "aXY=", uploadedBy: A.deviceId };
const later = () => new Date(Date.now() - 1000).toISOString();
const put = (sender, message) => roomTasks.receive({ sender: sender.deviceId, message: { kind: "room_task", spaceId: SPACE, ...message } });

console.log("1. the node keeps a change under the members' rules");
ok((await handRoomTaskToNodes(SPACE, { op: "upsert", task: task("t1") })) === 1 && (await roomTasks.held()).tasks.some((t) => t.id === "t1"),
  "the founder's device hands a new task to the node over its line; the node keeps it");
ok(!(await put(G, { op: "upsert", task: task("t2", { createdBy: G.deviceId }) })), "a plain member's new task → not kept");
ok(await put(A, { op: "upsert", task: task("t1", { status: "done", updatedAt: later() }) }), "the assignee sets its status → kept");
ok(!(await put(A, { op: "upsert", task: task("t1", { status: "done", title: "Anders", updatedAt: new Date().toISOString() }) })), "the assignee renames it → not kept");
ok(await put(F, { op: "upsert", task: task("t3", { proofVisibility: "requester_and_assignee", proofAttachment: proof }) }), "a task with a proof only for creator and assignee");
ok(await put(F, { op: "upsert", task: task("t4") }) && await put(F, { op: "remove", taskId: "t4", removedAt: later() }), "a task, then its removal by the founder");
// 4894: „Für alle im Haus sichtbar" off — only its creator and its people hold it.
ok(await put(F, { op: "upsert", task: task("t6", { visibleToAll: false }) }), "a task shut to all but its people → kept");
ok(!(await put(F, { op: "upsert", task: task("t7", { visibleToAll: "nein" }) })), "a visibility that is no yes/no → not kept");
ok(!(await put(F, { op: "upsert", task: task("t4", { updatedAt: new Date().toISOString() }) })), "deletion wins: a late edit does not bring it back");
const comment = { id: "c1", roomTaskId: "t1", authorId: G.deviceId, text: "Danke!", createdAt: later() };
ok(await put(G, { op: "comment", comment }), "a comment by its author → kept");
ok(!(await put(G, { op: "comment", comment: { ...comment, id: "c2", authorId: A.deviceId } })), "a comment in another member's name → not kept");
ok(!(await put(X, { op: "upsert", task: task("t5", { createdBy: X.deviceId }) })), "a device outside the house → nothing");

console.log("2. sealed");
ok(!JSON.stringify(store.db.prepare("SELECT sealed FROM node_room_tasks").all()).includes("Aufgabe"), "nothing readable in the node's table");

console.log("3. the member who was away");
const appliedM = [];
registerOwnHouseApplier(M.deviceId, (payload) => appliedM.push(payload));
let mark = onLine.length;
await handlers.dispatch({ type: "node_sync_request", space_id: SPACE, requester_id: M.deviceId });
const toM = onLine.slice(mark).filter((f) => f.type === "node_olm_send" && f.target_device_id === M.deviceId);
ok(toM.length >= 3, `the node sends the house and what it kept (${toM.length} messages)`);
asDevice(M);
for (const f of toM) await applyIncomingNodeOlm(relay(f));
const mine = loadRoomTasks(SPACE);
ok(appliedM.length === 1 && mine.find((t) => t.id === "t1")?.status === "done", "its app takes the house and the task as the assignee left it");
ok(mine.some((t) => t.id === "t3") && !mine.find((t) => t.id === "t3").proofAttachment, "the restricted proof is stripped for it");
ok(isRoomTaskTombstoned(SPACE, "t4") && !mine.some((t) => t.id === "t4"), "the removal reaches it");
ok(loadRoomTaskComments(SPACE).some((c) => c.id === "c1"), "and the comment");
ok(!mine.some((t) => t.id === "t2" || t.id === "t5"), "nothing the node did not keep");
ok(!mine.some((t) => t.id === "t6"), "a task shut to all but its people does not reach another member (4894)");
mark = onLine.length;
await roomTasks.sendTo(A.deviceId);
const forA = onLine.slice(mark).filter((f) => f.target_device_id === A.deviceId);
asDevice(A);
localStorage.setItem("aregoland_room_tasks_" + SPACE, "[]");
for (const f of forA) await applyIncomingNodeOlm(relay(f));
ok(!!loadRoomTasks(SPACE).find((t) => t.id === "t3")?.proofAttachment, "the assignee gets the proof");
ok(loadRoomTasks(SPACE).some((t) => t.id === "t6"), "the person of a shut task gets it (4894)");
ok((await roomTasks.sendTo(X.deviceId)) === 0, "a device outside the house gets nothing");

console.log("4. what the app refuses");
asDevice(F);
const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
asDevice(M);
localStorage.setItem("aregoland_room_tasks_" + SPACE, "[]");
space = { ...space, nodeGrants: [grant, withdrawn] };
save();
const rWithdrawn = await applyIncomingNodeOlm(relay(toM.at(-1)));
ok(rWithdrawn === "not_house_node", `from a node whose grant was withdrawn → not opened (${rWithdrawn})`);
space = { ...space, nodeGrants: [grant], members: space.members.filter((m) => m.deviceId !== M.deviceId) };
save();
ok(applyNodeRoomTasks({ tasks: [task("t1")] }, { spaceId: SPACE, myDeviceId: M.deviceId }) === 0 && loadRoomTasks(SPACE).length === 0, "a device no longer in the house takes nothing");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
