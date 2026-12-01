// 5644a (card 6.73) — the house's channel keys and sync asks also over the house's node.
//
// The real node door (`daemon/house-line-server.js`) with the real hand-over
// (`daemon/house-keys-line.js`), the real app line (`src/app/lib/house-line.ts`,
// founder key, line-bound proof, core) and the app's piece
// (`src/app/lib/house-sync-line.ts`). A second member is a raw line logged in
// with its own key.
//
//   1. a channel key the app shares goes to the node as well, and the node
//      hands it to the member it is sealed for, as the server writes it
//   2. a member's ask over the node reaches the founder's inbox (this app) as
//      the server's frame, the asker being the member's line
//   3. the app's own ask (`/space-sync-request` through the fetch wrap): copied
//      after the server took it or could not be reached, never after a refusal;
//      with no other founder line the node answers it itself
//   4. a key the node brings reaches the inbox of the identity the house knows
//      us as; a key for another house does not
//   5. each key and each ask once: the other way's copy is dropped
//
// Run: `npx tsx tests/house-keys-line.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const line = await import("../src/app/lib/house-line.ts");
const sync = await import("../src/app/lib/house-sync-line.ts");
const { startHouseLineServer } = await import("../daemon/house-line-server.js");
const { createHouseKeysLine } = await import("../daemon/house-keys-line.js");
const { founderSideOf } = await import("../daemon/node-mls.js");
const { isHouseDevice } = await import("../daemon/house-line-server.js");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await wait(25); }
  return fn();
}
const { subtle } = globalThis.crypto;
const b64 = (buf) => Buffer.from(buf).toString("base64");

// ── the founder's device (this app) ──────────────────────────────────────────
const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-12-01T00:00:00Z", keyType: "jwk", keyMaterial: "software" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });

const SPACE = "space-5644-keys";
const NODE = "node-BBBBBBBBBBBBBBBBBBBBBB";
const nodeKp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: { kty: "EC", crv: "P-256", x: nodeKp.publicKeyJwk.x, y: nodeKp.publicKeyJwk.y }, active: true });
ok(!!grant, "setup: the founder grants the node");
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, name: "Haus", channels: [], rooms: [], removedMembers: [], nodeGrants: [grant],
  members: [{ deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: "2026-12-01T00:00:00Z" }] }]));

// ── a second member: a raw line with its own key ─────────────────────────────
const bKp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const bJwk = await subtle.exportKey("jwk", bKp.publicKey);
const B = { kp: bKp, jwk: { kty: bJwk.kty, crv: bJwk.crv, x: bJwk.x, y: bJwk.y } };
B.id = await deriveDeviceIdFromJwk(B.jwk);
async function bAuth(nonce) {
  const session = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const sj = await subtle.exportKey("jwk", session.publicKey);
  const ts = Date.now();
  const cert = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, B.kp.privateKey, new TextEncoder().encode(`aregoland/ws-session/v1|${B.id}|${sj.x}|${sj.y}|${ts}`));
  const binding = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, session.privateKey, new TextEncoder().encode(`aregoland/ws-bind/v1|${B.id}|${nonce}|auth|`));
  return { type: "auth", deviceId: B.id, publicKeyJwk: B.jwk, auth_v: 3, signature: b64(cert), timestamp: ts, session_jwk: { kty: "EC", crv: "P-256", x: sj.x, y: sj.y }, binding: b64(binding) };
}
async function bLine(url) {
  const ws = new WebSocket(url);
  const raw = [];
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (e) => raw.push(e.data);
  ws.send(JSON.stringify({ type: "auth_challenge_request" }));
  await until(() => raw.length === 1);
  ws.send(JSON.stringify(await bAuth(JSON.parse(raw[0]).nonce)));
  await until(() => raw.length === 2);
  ok(JSON.parse(raw[1]).type === "auth_ok", "setup: the second member is on the node");
  raw.length = 0;
  return { ws, raw };
}

// ── the node: its door and the key / ask hand-over ────────────────────────────────
const state = { founderId: F.deviceId, members: [{ deviceId: F.deviceId, roles: ["founder"] }, { deviceId: B.id, roles: ["member"] }], content: { channels: [] } };
let srv = null;
const answered = [];
const handOver = createHouseKeysLine({ spaceId: SPACE, linesOf: (id) => srv.linesOf(id),
  isMember: (id) => isHouseDevice(state, null, id), founderSide: () => founderSideOf(state),
  answerSelf: async (id) => { answered.push(id); return { sent: true }; } });
srv = startHouseLineServer({ port: 0, host: "127.0.0.1", spaceId: SPACE, nodeId: NODE,
  houseState: () => state, anchor: () => null,
  onFrame: (id, msg, l, text) => { handOver.onFrame(id, msg, l, text); } });
await new Promise((r) => srv.server.once("listening", r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;
localStorage.setItem(`aregoland_house_lines_${SPACE}`, JSON.stringify([{ nodeId: NODE, url }]));
await line.reconcileHouseLines();
ok(await until(() => line.houseLineOpen(SPACE)), "setup: the app's house line is open");
const b = await bLine(url);

const payloadOf = (who, tag, extra = {}) => ({ sender_device_id: who, channel_id: "general", space_id: SPACE, olm_message: { type: 1, body: `sealed-${tag}` }, ...extra });
const bGot = (type) => b.raw.map((t) => JSON.parse(t)).filter((m) => m.type === type);
const askRequest = () => JSON.stringify({ method: "POST", path: "/space-sync-request", headers: [["Content-Type", "application/json"]],
  body: JSON.stringify({ founder_id: B.id, requester_id: F.deviceId, space_id: SPACE }) });

console.log("1. a channel key goes to the node as well");
const p1 = payloadOf(F.deviceId, "1");
ok(sync.copyKeyShareToHouseLine(SPACE, B.id, p1), "1 the key went on the house line");
ok(await until(() => bGot("space_sender_key_share").length === 1), "1 the node handed it to the member it is sealed for");
const k1 = bGot("space_sender_key_share")[0];
ok(JSON.stringify(k1.payload) === JSON.stringify(p1) && Object.keys(k1).join() === "type,payload", "1 as the server writes it: {type, payload}, unchanged");
ok(!sync.copyKeyShareToHouseLine("no-line-house", B.id, payloadOf(F.deviceId, "1b")), "1 a house without a line: false, the server way alone");
b.raw.length = 0;

console.log("2. a member's ask reaches the founder");
const received = [];
const unregister = sync.registerHouseSyncReceiver(F.deviceId, (text) => received.push(JSON.parse(text)));
b.ws.send(JSON.stringify({ type: "space_sync_request", space_id: SPACE, requester_id: "AC-SOMEONE-ELSE" }));
ok(await until(() => received.length === 1), "2 the ask reached the founder's inbox");
ok(received[0].type === "space_sync_request" && received[0].requester_id === B.id && received[0].space_id === SPACE, "2 as the server's frame, the asker being the member's line");
ok(answered.length === 0, "2 a founder line open: the node does not answer itself");
received.length = 0;

console.log("3. the app's own ask");
const fake = (status) => async () => (status === null ? null : { status, text: "{}" });
let a = await sync.withHouseLineCopy(fake(200))(askRequest());
ok(a?.status === 200 && await until(() => answered.length === 1) && answered[0] === F.deviceId, "3 taken by the server: the ask goes over the node too (no other founder line: the node answers)");
a = await sync.withHouseLineCopy(fake(403))(askRequest());
await wait(200);
ok(a?.status === 403 && answered.length === 1, "3 refused by the server (paused house): nothing over the node");
a = await sync.withHouseLineCopy(fake(null))(askRequest());
ok(a === null && await until(() => answered.length === 2), "3 the server unreachable: the node's way carries it");
ok(!sync.copySyncToHouseLine(JSON.stringify({ path: "/space-sync-request", body: JSON.stringify({ requester_id: F.deviceId }) })), "3 an ask without a house is not copied");

console.log("4. a key the node brings");
const theirs = payloadOf(B.id, "for-F");
b.ws.send(JSON.stringify({ type: "space_sender_key_share", space_id: SPACE, target: F.deviceId, payload: theirs }));
ok(await until(() => received.length === 1), "4 handed to the inbox of the identity the house knows us as");
ok(received[0].type === "space_sender_key_share" && JSON.stringify(received[0].payload) === JSON.stringify(theirs) && Object.keys(received[0]).join() === "type,payload", "4 as the server's frame");
unregister();
b.ws.send(JSON.stringify({ type: "space_sender_key_share", space_id: SPACE, target: F.deviceId, payload: payloadOf(B.id, "late") }));
await wait(300);
ok(received.length === 1, "4 unregistered: nothing more");

console.log("5. each key and each ask once");
const s1 = payloadOf(B.id, "d1");
ok(sync.houseSyncPasses("house", s1) && !sync.houseSyncPasses("server", JSON.parse(JSON.stringify(s1))), "5 a key over the node first: the server's copy is dropped");
const ask = (id) => ({ space_sync_request: id, space_id: SPACE });
ok(sync.houseSyncPasses("server", ask(B.id)) && !sync.houseSyncPasses("house", ask(B.id)), "5 an ask over the server first: the node's copy is dropped");
ok(sync.houseSyncPasses("house", ask(B.id)), "5 … and the next ask passes again");

line.stopHouseLines();
b.ws.close();
await srv.close();
finish();
