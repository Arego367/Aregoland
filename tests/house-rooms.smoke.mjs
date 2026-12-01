// 5642a (card 6.73) — a house's rooms also over its node.
//
// The real node door (`daemon/house-line-server.js`) with the real room relay
// (`daemon/house-rooms.js`), the real app line (`src/app/lib/house-line.ts`,
// founder key, line-bound proof, core) and the app's room tap
// (`src/app/lib/house-rooms.ts`) on a stand-in for the server room socket. A
// second member is a raw line logged in with its own key.
//
//   1. a tapped room is joined on the house line
//   2. what the app sends in the room goes both ways; the line's own frames do not
//   3. a frame from the other member reaches the room's handler once, whichever
//      way comes first; a repeat over the same way is no duplicate
//   4. the line comes back: the room is joined again by itself
//   5. a publisher's frame without a listening socket (MLS) goes over the line too
//   6. the server socket closes: the room is left on the node
//   7. the pieces: fingerprint, room tag, dedupe window
//
// Run: `npx tsx tests/house-rooms.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const line = await import("../src/app/lib/house-line.ts");
const rooms = await import("../src/app/lib/house-rooms.ts");
const { startHouseLineServer } = await import("../daemon/house-line-server.js");
const { createHouseRooms } = await import("../daemon/house-rooms.js");
const { computeRestrictedChannelAcls } = await import("../daemon/house-lists.js");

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

const SPACE = "space-5642-rooms";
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

// ── the node: its door and its rooms ─────────────────────────────────────────
const state = { founderId: F.deviceId, members: [{ deviceId: F.deviceId, roles: ["founder"] }, { deviceId: B.id, roles: ["member"] }], content: { channels: [] } };
let relay;
const nodeGot = [];
async function door(port = 0) {
  relay = createHouseRooms({ spaceId: SPACE, computeRestrictedChannelAcls, isMember: (id) => state.members.some((m) => m.deviceId === id) });
  relay.setHouseState(state);
  const d = startHouseLineServer({ port, host: "127.0.0.1", spaceId: SPACE, nodeId: NODE,
    houseState: () => state, anchor: () => null,
    onFrame: (id, msg, l, text) => { nodeGot.push({ id, msg }); relay.onFrame(id, msg, l, text); }, onClose: (l) => relay.onClose(l) });
  await new Promise((r) => d.server.once("listening", r));
  return { d, url: `ws://127.0.0.1:${d.server.address().port}` };
}

/** A stand-in for the server room socket: what it sent, and a handler as the screens set it. */
class ServerSocket extends EventTarget {
  constructor() { super(); this.readyState = 1; this.sent = []; this.onmessage = null; }
  send(d) { this.sent.push(d); }
  close() { this.readyState = 3; this.dispatchEvent(new Event("close")); }
  fromServer(text) { this.onmessage?.({ data: text }); }
}

let { d, url } = await door();
localStorage.setItem(`aregoland_house_lines_${SPACE}`, JSON.stringify([{ nodeId: NODE, url }]));
await line.reconcileHouseLines();
ok(await until(() => line.houseLineOpen(SPACE)), "setup: the app's house line is open");
let b = await bLine(url);

const ROOM = `space-chat:${SPACE}:ch-1`;
console.log("1. a tapped room is joined on the house line");
const sock = new ServerSocket();
const handled = [];
sock.onmessage = (ev) => handled.push(ev.data);
rooms.tapHouseRoom(sock, SPACE, ROOM);
ok(await until(() => relay.counts()[ROOM] === 1), "1 the node holds this device in the room");
b.ws.send(JSON.stringify({ type: "room_join", room: ROOM }));
ok(await until(() => relay.counts()[ROOM] === 2), "1 and the other member, who joined it");
b.raw.length = 0;

console.log("2. what the app sends goes both ways");
const post = JSON.stringify({ type: "space-chat-msg", msg: { id: "p1", enc: "sealed" } });
sock.send(post);
ok(sock.sent.at(-1) === post, "2 the server socket sent it as before");
ok(await until(() => b.raw.length === 1), "2 the other member got it over the node");
ok(b.raw[0] === rooms.withRoom(post, ROOM), "2 the same text with the room named at its end");
sock.send(JSON.stringify({ type: "join", roomId: ROOM }));
sock.send(JSON.stringify({ type: "auth", deviceId: F.deviceId }));
sock.send(JSON.stringify({ type: "ping" }));
await wait(200);
ok(b.raw.length === 1 && sock.sent.length === 4, "2 the line's own frames (join, auth, ping) stay on the server socket");
ok(!nodeGot.some((g) => g.id === F.deviceId && typeof g.msg.room === "string" && ["join", "auth", "ping"].includes(g.msg.type)), "2 … and never reach the node (a login proof is the server line's)");

console.log("3. the other member's frame reaches the handler once");
const theirs = JSON.stringify({ type: "space-chat-msg", msg: { id: "q1", enc: "sealed" } });
b.ws.send(rooms.withRoom(theirs, ROOM));
ok(await until(() => handled.length === 1), "3 over the node first: handed to the room's handler");
ok(handled[0] === theirs, "3 as the server would have brought it (no room tag)");
sock.fromServer(theirs);
await wait(50);
ok(handled.length === 1, "3 the server's copy after it is dropped");
const second = JSON.stringify({ type: "space-chat-gossip", msg: { id: "q2" }, hopCount: 1 });
sock.fromServer(second);
ok(handled.length === 2, "3 over the server first: handed on");
b.ws.send(rooms.withRoom(second, ROOM));
await wait(200);
ok(handled.length === 2, "3 the node's copy after it is dropped");
const digest = JSON.stringify({ type: "space-chat-digest", requesterId: B.id });
sock.fromServer(digest);
sock.fromServer(digest);
ok(handled.length === 4, "3 a repeat over the same way is no duplicate (a digest asked twice)");
b.ws.send(rooms.withRoom(JSON.stringify({ type: "joined", room: ROOM }), ROOM));
await wait(150);
ok(handled.length === 4, "3 a `joined` a member puts into the room never reaches the handler");

console.log("4. the line comes back: the room is joined again");
const port = d.server.address().port;
b.ws.close();
await d.close();
ok(await until(() => !line.houseLineOpen(SPACE), 3000), "4 the line is gone");
({ d, url } = await door(port));
ok(await until(() => line.houseLineOpen(SPACE), 15000), "4 open again by itself");
ok(await until(() => relay.counts()[ROOM] === 1), "4 the room is joined again on the fresh line, unasked");
b = await bLine(url);
b.ws.send(JSON.stringify({ type: "room_join", room: ROOM }));
await until(() => relay.counts()[ROOM] === 2);
b.raw.length = 0;

console.log("5. a publisher's frame without a listening socket");
const MLS = `space-mls:${SPACE}`;
b.ws.send(JSON.stringify({ type: "room_join", room: MLS }));
await until(() => relay.counts()[MLS] === 1);
b.raw.length = 0;
const commit = JSON.stringify({ type: "mls", kind: "commit", epoch: 2, msg: "AA", ack: "a1" });
ok(rooms.sendToHouseRoom(SPACE, MLS, commit) === true, "5 sent on the house line");
ok(await until(() => b.raw.length === 1) && b.raw[0] === rooms.withRoom(commit, MLS), "5 the member in the MLS room got it");
ok(rooms.sendToHouseRoom("space-without-line", MLS, commit) === false, "5 a house without a line: false (the server way alone)");

console.log("6. the server socket closes: the room is left");
sock.close();
ok(await until(() => relay.counts()[ROOM] === 1), "6 only the other member is left in the room on the node");
ok(!rooms.houseRoomsHeld().includes(ROOM), "6 the app holds the room no more");

console.log("7. the pieces");
ok(rooms.withoutRoom(rooms.withRoom(post, ROOM), ROOM) === post, "7 the room tag goes on and comes off exactly");
ok(rooms.withRoom("{}", ROOM) === null && rooms.withRoom("[1]", ROOM) === null, "7 a frame that is no object gets no tag");
ok(rooms.frameFingerprint(post) !== rooms.frameFingerprint(post.replace("p1", "p2")), "7 another frame, another fingerprint");
ok(rooms.isLineOwnFrame('{"type":"auth_challenge_request"}') && !rooms.isLineOwnFrame(post), "7 the line's own frames are told apart");
let t = 0;
const dd = new rooms.TwoWayDedupe(() => t);
ok(dd.pass("house", "x") && !dd.pass("server", "x"), "7 the copy over the other way is dropped");
ok(dd.pass("server", "x"), "7 … once: a third arrival passes");
dd.pass("house", "y");
t += rooms.HOUSE_ROOM_SEEN_MS + 1;
ok(dd.pass("server", "y"), "7 after the window the other way's copy passes (no frame is held back for ever)");

b.ws.close();
line.stopHouseLines();
await d.close();
finish();
