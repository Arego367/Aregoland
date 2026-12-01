// 5643a (card 6.73) — the house sync also over the house's node.
//
// The real node door (`daemon/house-line-server.js`) with the real house sync
// hand-over (`daemon/house-sync-line.js`), the real app line
// (`src/app/lib/house-line.ts`, founder key, line-bound proof, core) and the
// app's sync piece (`src/app/lib/house-sync-line.ts`). A second member is a
// raw line logged in with its own key.
//
//   1. a `/space-sync` request the core writes goes to the node as well, and the
//      node hands the envelope to the member it is sealed for
//   2. the fetch wrap: copied after the server took it or could not be reached,
//      never after a refusal; the server's answer is the caller's
//   3. not a `/space-sync`, or no line: nothing on the node
//   4. an envelope the node brings reaches the inbox of the identity the house
//      knows us as, marked as the line's; another house's frame does not
//   5. each envelope once: the other way's copy is dropped, a repeat over the
//      same way passes
//
// Run: `npx tsx tests/house-sync-line.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const line = await import("../src/app/lib/house-line.ts");
const sync = await import("../src/app/lib/house-sync-line.ts");
const { startHouseLineServer } = await import("../daemon/house-line-server.js");
const { createHouseSyncLine } = await import("../daemon/house-sync-line.js");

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

const SPACE = "space-5643-sync";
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

// ── the node: its door and the sync hand-over ────────────────────────────────
const state = { founderId: F.deviceId, members: [{ deviceId: F.deviceId, roles: ["founder"] }, { deviceId: B.id, roles: ["member"] }], content: { channels: [] } };
let srv = null;
const handOver = createHouseSyncLine({ spaceId: SPACE, linesOf: (id) => srv.linesOf(id) });
srv = startHouseLineServer({ port: 0, host: "127.0.0.1", spaceId: SPACE, nodeId: NODE,
  houseState: () => state, anchor: () => null,
  onFrame: (id, msg, l, text) => { handOver.onFrame(id, msg, l, text); } });
await new Promise((r) => srv.server.once("listening", r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;
localStorage.setItem(`aregoland_house_lines_${SPACE}`, JSON.stringify([{ nodeId: NODE, url }]));
await line.reconcileHouseLines();
ok(await until(() => line.houseLineOpen(SPACE)), "setup: the app's house line is open");
const b = await bLine(url);

/** A request as the core hands it to the fetch rule (`traffic.rs` sync_request). */
const request = (target, enc, extra = {}, path = "/space-sync") => JSON.stringify({
  method: "POST", path, headers: [["Content-Type", "application/json"]],
  body: JSON.stringify({ target_user_id: target, space_id: SPACE, enc, ...extra }),
});
const myEnc = (tag) => ({ v: 1, sender_device_id: F.deviceId, olm_message: { type: 1, body: `sealed-${tag}` } });
const bGot = () => b.raw.map((t) => JSON.parse(t)).filter((m) => m.type === "space_sync_enc");

console.log("1. a /space-sync request goes to the node as well");
ok(sync.copySyncToHouseLine(request(B.id, myEnc("1"))), "1 the envelope went on the house line");
ok(await until(() => bGot().length === 1), "1 the node handed it to the member it is sealed for");
ok(JSON.stringify(bGot()[0].enc) === JSON.stringify(myEnc("1")) && bGot()[0].space_id === SPACE, "1 as the server writes it: the house and the envelope unchanged");
b.raw.length = 0;
ok(sync.copySyncToHouseLine(request(B.id, myEnc("1n"), { notice: true })), "1 a notice goes too");
ok(await until(() => bGot().length === 1) && bGot()[0].notice === true, "1 … with its mark");
b.raw.length = 0;

console.log("2. the fetch wrap");
const fake = (status) => async () => (status === null ? null : { status, text: "{}" });
let a = await sync.withHouseLineCopy(fake(200))(request(B.id, myEnc("2a")));
ok(a?.status === 200, "2 the caller gets the server's answer");
ok(await until(() => bGot().length === 1), "2 taken by the server: the envelope goes over the node too");
b.raw.length = 0;
a = await sync.withHouseLineCopy(fake(403))(request(B.id, myEnc("2b")));
await wait(200);
ok(a?.status === 403 && bGot().length === 0, "2 refused by the server (ban, block, pause): nothing over the node");
a = await sync.withHouseLineCopy(fake(413))(request(B.id, myEnc("2c")));
await wait(200);
ok(bGot().length === 0, "2 too big for the server: nothing over the node either");
a = await sync.withHouseLineCopy(fake(null))(request(B.id, myEnc("2d")));
ok(a === null && await until(() => bGot().length === 1), "2 the server unreachable: the node's way carries it");
b.raw.length = 0;

console.log("3. not a /space-sync, or no line");
ok(!sync.copySyncToHouseLine(request(B.id, myEnc("3a"), {}, "/space-sync-request")), "3 another path is not copied");
ok(!sync.copySyncToHouseLine("not json"), "3 a broken request is not copied");
ok(!sync.copySyncToHouseLine(JSON.stringify({ path: "/space-sync", body: JSON.stringify({ target_user_id: B.id, space_id: SPACE }) })), "3 a body without an envelope is not copied");
ok(!sync.copySyncToHouseLine(JSON.stringify({ path: "/space-sync", body: JSON.stringify({ target_user_id: B.id, space_id: "no-line-house", enc: myEnc("3d") }) })), "3 a house without a line: false, the server way alone");
await wait(200);
ok(bGot().length === 0, "3 nothing reached the node");

console.log("4. the node's envelope reaches the inbox");
const received = [];
const unregister = sync.registerHouseSyncReceiver(F.deviceId, (text) => received.push(text));
const theirs = { v: 1, sender_device_id: B.id, olm_message: { type: 1, body: "for-F-1" } };
b.ws.send(JSON.stringify({ type: "space_sync", space_id: SPACE, target: F.deviceId, enc: theirs, report: true }));
ok(await until(() => received.length === 1), "4 handed to the inbox of the identity the house knows us as");
const r0 = JSON.parse(received[0]);
ok(r0.type === "space_sync_enc" && r0.space_id === SPACE && JSON.stringify(r0.enc) === JSON.stringify(theirs) && r0.report === true, "4 as the server's frame, mark included");
const ev = sync.markFromHouseLine({ data: received[0] });
ok(sync.isFromHouseLine(ev) && !sync.isFromHouseLine({ data: received[0] }), "4 the event is marked as the line's, a server event is not");
unregister();
b.ws.send(JSON.stringify({ type: "space_sync", space_id: SPACE, target: F.deviceId, enc: { ...theirs, olm_message: { type: 1, body: "for-F-2" } } }));
await wait(300);
ok(received.length === 1, "4 unregistered: nothing more");

console.log("5. each envelope once");
const e1 = { v: 1, sender_device_id: B.id, olm_message: { body: "d1" } };
ok(sync.houseSyncPasses("house", e1), "5 first over the node: opened");
ok(!sync.houseSyncPasses("server", JSON.parse(JSON.stringify(e1))), "5 the server's copy after it: dropped");
const e2 = { v: 1, sender_device_id: B.id, olm_message: { body: "d2" } };
ok(sync.houseSyncPasses("server", e2) && !sync.houseSyncPasses("house", e2), "5 the other order too");
const e3 = { v: 1, sender_device_id: B.id, olm_message: { body: "d3" } };
ok(sync.houseSyncPasses("server", e3) && sync.houseSyncPasses("server", e3), "5 a repeat over the same way passes");

line.stopHouseLines();
b.ws.close();
await srv.close();
finish();
