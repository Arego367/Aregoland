// 5645a (card 6.73) — the node's own frames also over the house's line.
//
// The real node door (`daemon/house-line-server.js`) with the real node piece
// (`daemon/house-node-line.js`), the real app line (`src/app/lib/house-line.ts`,
// founder key, line-bound proof, core) and the app's piece
// (`src/app/lib/house-node-line.ts`). A second member is a raw line.
//
//   1. a sealed packet for the node goes on the line too — to that node only;
//      the node takes it as the server's `node_wishes`, the sender being the line
//   2. after `/space-node-send`: copied unless the server refused it; alone
//      when the server is out of reach
//   3. an Olm message for the node (the server's body) goes on the line too —
//      only as the identity the line logged in as
//   4. the node's own frames reach the app stamped with the line's node,
//      never with what the frame names; others are not taken
//   5. each frame once: the other way's copy is dropped, a same-way repeat passes
//
// Run: `npx tsx tests/house-node-line.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const line = await import("../src/app/lib/house-line.ts");
const nodeFrames = await import("../src/app/lib/house-node-line.ts");
const { postSealedToNode } = await import("../src/app/lib/space-nodes.ts");
const { startHouseLineServer, isHouseDevice } = await import("../daemon/house-line-server.js");
const { createHouseNodeLine } = await import("../daemon/house-node-line.js");
const { founderSideOf } = await import("../daemon/node-mls.js");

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

const SPACE = "space-5645-node";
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

// ── the node: its door and its own frames ────────────────────────────────────
const state = { founderId: F.deviceId, members: [{ deviceId: F.deviceId, roles: ["founder"] }, { deviceId: B.id, roles: ["member"] }],
  nodeGrants: [{ node_id: NODE, active: true }], content: { channels: [] } };
let srv = null;
const handed = [];
const nodeLine = createHouseNodeLine({ spaceId: SPACE, nodeId: NODE, linesOf: (id) => srv.linesOf(id),
  isMember: (id) => isHouseDevice(state, null, id), founderSide: () => founderSideOf(state),
  grantActive: () => true, dispatch: async (m) => { handed.push(m); return true; } });
srv = startHouseLineServer({ port: 0, host: "127.0.0.1", spaceId: SPACE, nodeId: NODE,
  houseState: () => state, anchor: () => null,
  onFrame: (id, msg, l, text) => { nodeLine.onFrame(id, msg, l, text); } });
await new Promise((r) => srv.server.once("listening", r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;
localStorage.setItem(`aregoland_house_lines_${SPACE}`, JSON.stringify([{ nodeId: NODE, url }]));
await line.reconcileHouseLines();
ok(await until(() => line.houseLineOpen(SPACE)), "setup: the app's house line is open");
ok(line.houseLineNode(SPACE) === NODE && line.houseLineNode("no-line-house") === null, "setup: the line names its node");
const b = await bLine(url);

console.log("1. a sealed packet for the node");
ok(nodeFrames.copyPacketToHouseLine(SPACE, NODE, "enc-1", "wishes"), "1 the packet went on the house line");
ok(await until(() => handed.length === 1), "1 the node took it");
ok(JSON.stringify(handed[0]) === JSON.stringify({ type: "node_wishes", space_id: SPACE, from: F.deviceId, from_founder: true, enc: "enc-1" }), "1 as the server's node_wishes, the sender being the app's line");
ok(!nodeFrames.copyPacketToHouseLine(SPACE, "node-OTHER", "enc-1b", "wishes"), "1 a packet for another node does not take this line");
ok(!nodeFrames.copyPacketToHouseLine("no-line-house", NODE, "enc-1c", "wishes"), "1 a house without a line: false, the server way alone");
handed.length = 0;

console.log("2. after the server's door");
const realFetch = globalThis.fetch;
const answerWith = (status) => { globalThis.fetch = async () => { if (status === null) throw new Error("offline"); return new Response("{}", { status }); }; };
answerWith(200);
ok(await postSealedToNode(SPACE, NODE, "enc-2", "tok", "wishes") === true && await until(() => handed.length === 1) && handed[0].enc === "enc-2", "2 taken by the server: the packet goes over the line too");
answerWith(403);
ok(await postSealedToNode(SPACE, NODE, "enc-3", "tok", "wishes") === false, "2 refused by the server: false");
await wait(200);
ok(handed.length === 1, "2 … and nothing over the line");
answerWith(null);
ok(await postSealedToNode(SPACE, NODE, "enc-4", "tok", "site") === true && await until(() => handed.length === 2) && handed[1].type === "node_site", "2 the server unreachable: the line alone carries it (the founder's page as node_site)");
globalThis.fetch = realFetch;
handed.length = 0;

console.log("3. an Olm message for the node");
const postBody = JSON.stringify({ space_id: SPACE, node_id: NODE, sender_device_id: F.deviceId, olm_message: { type: 0, body: "olm-body-1" },
  sender_bundle: { identityKey: "ik" }, sender_public_key_jwk: F.publicKeyJwk, signature: "sig", timestamp: 1 });
ok(nodeFrames.copyOlmToHouseLine(SPACE, NODE, F.deviceId, postBody), "3 the message went on the house line");
ok(await until(() => handed.length === 1), "3 the node took it");
ok(handed[0].type === "node_olm" && handed[0].sender_device_id === F.deviceId && handed[0].olm_message.body === "olm-body-1"
  && handed[0].sender_bundle?.identityKey === "ik" && handed[0].sender_public_key_jwk?.x === F.publicKeyJwk.x && !("signature" in handed[0]),
  "3 as the server's node_olm: sender = the line, bundle and key along, the server's proof not");
ok(!nodeFrames.copyOlmToHouseLine(SPACE, NODE, B.id, postBody), "3 a message of another identity than the line's: not on this line");
ok(!nodeFrames.copyOlmToHouseLine(SPACE, NODE, F.deviceId, "{not json"), "3 a body that is no JSON: not copied");
handed.length = 0;

console.log("4. the node's own frames reach the app");
const heard = [];
const off = line.onHouseLineFrame((space, frame, node) => { if (String(frame.type).startsWith("node_")) heard.push({ space, frame, node }); });
ok(nodeLine.copyOut({ type: "node_wishes_send", target_user_id: F.deviceId, space_id: SPACE, enc: "w-1" }), "4 the node sends a Wünsche packet to the app");
ok(await until(() => heard.length === 1) && heard[0].node === NODE, "4 it arrives, with the line's node");
const stamped = nodeFrames.nodeFrameFromLine(SPACE, NODE, { ...heard[0].frame, node_id: "node-FORGED" });
ok(stamped?.node_id === NODE && stamped.type === "node_wishes" && stamped.enc === "w-1", "4 stamped with the line's node, never with what the frame names");
nodeLine.copyOut({ type: "node_olm_send", space_id: SPACE, target_device_id: F.deviceId, olm_message: { type: 1, body: "o-1" } });
nodeLine.copyOut({ type: "node_report_send", target_user_id: F.deviceId, space_id: SPACE, enc: "r-1" });
ok(await until(() => heard.length === 3), "4 an Olm message and a page report arrive too");
const o = nodeFrames.nodeFrameFromLine(SPACE, NODE, heard[1].frame);
ok(o?.type === "node_olm_from" && o.target_device_id === F.deviceId && o.olm_message.body === "o-1", "4 the Olm message as the server's node_olm_from");
ok(nodeFrames.nodeFrameFromLine(SPACE, NODE, heard[2].frame)?.type === "node_report", "4 the report as the server's node_report");
ok(nodeFrames.nodeFrameFromLine("another-house", NODE, heard[0].frame) === null, "4 a frame naming another house than the line's: not taken");
ok(nodeFrames.nodeFrameFromLine(SPACE, NODE, { type: "node_site", space_id: SPACE, enc: "x" }) === null
  && nodeFrames.nodeFrameFromLine(SPACE, NODE, { type: "node_wishes", space_id: SPACE }) === null, "4 a frame the node never writes to a member, or without content: not taken");
off();

console.log("5. each once");
const w = { type: "node_wishes", space_id: SPACE, node_id: NODE, enc: "dup-1" };
ok(nodeFrames.nodeFramePasses("server", w) && !nodeFrames.nodeFramePasses("house", w), "5 the server's copy first: the line's copy is dropped");
const r = { type: "node_olm_from", olm_message: { type: 1, body: "dup-2" } };
ok(nodeFrames.nodeFramePasses("house", r) && !nodeFrames.nodeFramePasses("server", r), "5 the line's copy first: the server's copy is dropped (an Olm message opens once)");
const s = { type: "node_report", enc: "dup-3" };
ok(nodeFrames.nodeFramePasses("server", s) && nodeFrames.nodeFramePasses("server", s), "5 a repeat over the same way passes");
ok(nodeFrames.nodeFramePasses("server", { type: "space_sync_enc" }), "5 a frame without node content passes untouched");

line.stopHouseLines();
b.ws.close();
await srv.close();
finish();
