// 5657a (card 6.73) — a house call's signals also over the house's node.
//
// The real node door (`daemon/house-line-server.js`) with the real hand-over
// (`daemon/house-call-line.js`, its call roster as the server's frames left
// it), the real app line (`src/app/lib/house-line.ts`, founder key,
// line-bound proof, core) and the app's piece (`src/app/lib/house-call-line.ts`).
// A second member is a raw line logged in with its own key.
//
//   1. the app's SDP goes to the node as well, and the node hands it to the
//      participant it is for, as the server writes it, from the app's line
//   2. what is not copied: another kind, another house, another identity than
//      the line's, a house without a line
//   3. the node's frames for this device reach the call: an ICE candidate, a
//      leave of the other; one for another target does not
//   4. the founder (the call's moderator) mutes and removes the member over the node
//   5. each frame once: the copy over the other way is dropped
//   6. 5658a: the app joins the call over the node too; the node's joined,
//      the other's participant_joined and its no reach the call; one
//      `space_call_joined` either way
//   7. 5659a: the call's questions over the node too: a question frame is
//      copied, the node's question for the other and the anonymous one reach
//      both without the asker; which node question frames the questions take
//   8. 5714a: the join carries the identity's server-signed `capTicket` and no
//      self-said `cap`; without a held ticket it goes bare and a new ticket is
//      asked for on the side
//   9. 5764a: the call's relay from the node (`house_relay_ask`, the real
//      daemon/house-relay.js): node ICE servers kept until ttl less the margin,
//      forgotten at a line reopen; a node without relay, a silent node → none;
//      a house without a line → null (our relay until the cut); a broken
//      answer is none; the call manager never takes our relay for a house with
//      a line, the SFU gets the node's servers
//
// Run: `npx tsx tests/house-call-line.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const line = await import("../src/app/lib/house-line.ts");
const call = await import("../src/app/lib/house-call-line.ts");
const { startHouseLineServer } = await import("../daemon/house-line-server.js");
const { createHouseCallLine } = await import("../daemon/house-call-line.js");
const { createHouseRelay } = await import("../daemon/house-relay.js");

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

const SPACE = "space-5657-call";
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

// ── the node: its door, the call roster, the hand-over ────────────────────────
const state = { founderId: F.deviceId, members: [{ deviceId: F.deviceId, roles: ["founder"] }, { deviceId: B.id, roles: ["member"] }], content: { channels: [] } };
const OTHER = "AC-0000-0000-0000-0000-0000-00A1"; // a third participant without a line
let roster = { participants: [F.deviceId, B.id, OTHER], moderatorId: F.deviceId, moderatorIds: [F.deviceId], guestIds: [], mode: "mesh" };
let srv = null;
const appJoins = [];
const handOver = createHouseCallLine({ spaceId: SPACE, linesOf: (id) => srv.linesOf(id), callRoster: () => roster,
  isMember: (id) => state.members.some((m) => m.deviceId === id) });
// 5764a: the node's relay (a config as install.sh writes it; swapped for 9).
let relayCfg = { secret: "ab".repeat(32), host: "house.example.eu", port: 3478, tlsPort: 5349 };
let relayOn = true;
let relayAsks = 0;
const relayFor = () => createHouseRelay({ spaceId: SPACE, relay: relayCfg });
let houseRelay = relayFor();
srv = startHouseLineServer({ port: 0, host: "127.0.0.1", spaceId: SPACE, nodeId: NODE,
  houseState: () => state, anchor: () => null,
  onFrame: (id, msg, l, text) => {
    if (msg?.type === "house_relay_ask") { relayAsks++; if (!relayOn) return; houseRelay.onFrame(id, msg, l); return; }
    if (msg?.type === "space_call_join" && id === F.deviceId) appJoins.push(msg); handOver.onFrame(id, msg, l, text); } });
await new Promise((r) => srv.server.once("listening", r));
const url = `ws://127.0.0.1:${srv.server.address().port}`;
localStorage.setItem(`aregoland_house_lines_${SPACE}`, JSON.stringify([{ nodeId: NODE, url }]));
await line.reconcileHouseLines();
ok(await until(() => line.houseLineOpen(SPACE)), "setup: the app's house line is open");
const b = await bLine(url);
const bGot = (type) => b.raw.map((t) => JSON.parse(t)).filter((m) => m.type === type);
const sealed = (tag) => ({ v: 1, iv: `iv-${tag}`, ct: `ct-${tag}` });

console.log("1. the app's SDP goes to the node as well");
const sdp = { type: "space_call_sdp", spaceId: SPACE, targetId: B.id, sealedSdp: sealed("1"), sdpType: "offer" };
ok(call.copyCallFrameToHouseLine(SPACE, F.deviceId, sdp), "1 the SDP went on the house line");
ok(await until(() => bGot("space_call_sdp").length === 1), "1 the node handed it to the participant it is for");
const s1 = bGot("space_call_sdp")[0];
ok(s1.fromId === F.deviceId && s1.targetId === B.id && JSON.stringify(s1.sealedSdp) === JSON.stringify(sdp.sealedSdp)
  && Object.keys(s1).join() === "type,spaceId,fromId,targetId,sealedSdp,sdpType", "1 as the server writes it, from the app's line");
b.raw.length = 0;

console.log("2. what is not copied");
ok(!call.copyCallFrameToHouseLine(SPACE, F.deviceId, { type: "space_call_reaction", spaceId: SPACE }), "2 another kind (one only the server carries)");
ok(!call.copyCallFrameToHouseLine(SPACE, F.deviceId, { ...sdp, spaceId: "another-house" }), "2 a frame naming another house");
ok(!call.copyCallFrameToHouseLine(SPACE, B.id, sdp), "2 another identity than the one the line logged in as");
ok(!call.copyCallFrameToHouseLine("no-line-house", F.deviceId, { ...sdp, spaceId: "no-line-house" }), "2 a house without a line: false, the server way alone");

console.log("3. the node's frames for this device");
const got = [];
const off = call.onHouseCallFrame(SPACE, F.deviceId, (f) => got.push(f));
const ice = { type: "space_call_ice", spaceId: SPACE, targetId: F.deviceId, sealedCandidate: sealed("3") };
b.ws.send(JSON.stringify(ice));
ok(await until(() => got.length === 1), "3 an ICE candidate for this device reaches the call");
ok(got[0].type === "space_call_ice" && got[0].fromId === B.id && JSON.stringify(got[0].sealedCandidate) === JSON.stringify(ice.sealedCandidate), "3 as the server's frame, from the member's line");
b.ws.send(JSON.stringify({ ...ice, targetId: OTHER, sealedCandidate: sealed("3b") }));
await wait(250);
ok(got.length === 1, "3 one for another participant does not reach this device");
b.ws.send(JSON.stringify({ type: "space_call_leave", spaceId: SPACE }));
ok(await until(() => got.length === 2), "3 the member's leave reaches the call");
ok(got[1].type === "space_call_participant_left" && got[1].deviceId === B.id && got[1].participantCount === 2
  && JSON.stringify(got[1].moderatorIds) === JSON.stringify([F.deviceId]), "3 as the server's participant_left");
off();
roster = { ...roster, participants: [F.deviceId, B.id, OTHER] };
b.ws.send(JSON.stringify({ ...ice, sealedCandidate: sealed("3c") }));
await wait(250);
ok(got.length === 2, "3 unsubscribed: nothing more");

console.log("4. the moderator mutes and removes over the node");
ok(call.copyCallFrameToHouseLine(SPACE, F.deviceId, { type: "space_call_mute_remote", spaceId: SPACE, targetId: B.id, track: "audio" }), "4 the mute went on the house line");
ok(await until(() => bGot("space_call_muted_by_moderator").length === 1) && bGot("space_call_muted_by_moderator")[0].moderatorId === F.deviceId, "4 the member is muted, by the founder's line");
ok(call.copyCallFrameToHouseLine(SPACE, F.deviceId, { type: "space_call_kick", spaceId: SPACE, targetId: B.id }), "4 the kick went on the house line");
ok(await until(() => bGot("space_call_kicked").length === 1) && bGot("space_call_kicked")[0].moderatorId === F.deviceId, "4 the member is removed");

console.log("5. each frame once");
const d = new call.HouseCallDedupe();
const f5 = { type: "space_call_sdp", spaceId: SPACE, fromId: B.id, targetId: F.deviceId, sealedSdp: sealed("5"), sdpType: "answer" };
ok(d.pass("house", f5) && !d.pass("server", JSON.parse(JSON.stringify(f5))), "5 an SDP over the node first: the server's copy is dropped");
const l5 = { type: "space_call_participant_left", spaceId: SPACE, deviceId: B.id, participantCount: 1, moderatorId: F.deviceId, moderatorIds: [F.deviceId], guestIds: [], mode: "mesh" };
ok(d.pass("server", l5) && !d.pass("house", { ...l5, moderatorId: undefined }), "5 a leave over the server first: the node's copy is dropped (the server's richer frame was taken)");
ok(d.pass("server", l5), "5 … and a repeat over the same way passes");
ok(d.pass("house", { ...f5, sealedSdp: sealed("5b") }), "5 another SDP passes");
ok(d.pass("server", { type: "space_call_joined", spaceId: SPACE }) && d.pass("server", { type: "space_call_joined", spaceId: SPACE }), "5 a repeated joined over the same way passes (a re-join)");
ok(!d.pass("house", { type: "space_call_joined", spaceId: SPACE, participants: [F.deviceId] }), "5 5658a: … the node's joined beside the server's is dropped");
ok(d.pass("server", { type: "space_call_guest_admitted", spaceId: SPACE }) && d.pass("server", { type: "space_call_guest_admitted", spaceId: SPACE }), "5 a frame only the server sends is never held back");
ok(call.callFrameKey({ type: "space_call_kicked", targetId: B.id, moderatorId: F.deviceId }) !== call.callFrameKey({ type: "space_call_kicked", targetId: F.deviceId, moderatorId: F.deviceId }), "5 kicks of two devices are two frames");

console.log("6. 5658a: the call itself over the node");
roster = null; // the server's call is gone: the node runs it alone
const got6 = [];
const off6 = call.onHouseCallFrame(SPACE, F.deviceId, (f) => got6.push(f));
ok(!call.joinCallOverHouseLine(SPACE, B.id), "6 not as another identity than the line's");
ok(!call.joinCallOverHouseLine("no-line-house", F.deviceId), "6 a house without a line: false, the server way alone");
ok(call.joinCallOverHouseLine(SPACE, F.deviceId), "6 the join went on the house line");
ok(await until(() => got6.some((f) => f.type === "space_call_joined")), "6 the node's joined reaches the call");
const j6 = got6.find((f) => f.type === "space_call_joined");
ok(JSON.stringify(j6.participants) === JSON.stringify([F.deviceId]) && j6.moderatorId === F.deviceId, "6 … naming this device, the call's opener");
b.raw.length = 0;
b.ws.send(JSON.stringify({ type: "space_call_join", spaceId: SPACE }));
ok(await until(() => got6.some((f) => f.type === "space_call_participant_joined" && f.deviceId === B.id)), "6 the other's join reaches the call as participant_joined");
ok(await until(() => bGot("space_call_joined").length === 1) && bGot("space_call_joined")[0].participants.length === 2, "6 the other hears everyone in its joined");
ok(!got6.some((f) => f.type === "space_call_joined" && f.participants.length === 2), "6 the other's joined does not reach this device");
call.joinCallOverHouseLine(SPACE, F.deviceId);
ok(await until(() => got6.some((f) => f.type === "space_call_error")) && got6.find((f) => f.type === "space_call_error").error === "already_joined", "6 the node's no reaches the call (the manager decides whether it counts)");
off6();

console.log("7. 5659a: the call's questions over the node");
const KEY7 = "c".repeat(64);
const got7 = [];
const off7 = call.onHouseQuestionFrame(SPACE, (f) => got7.push(f));
b.raw.length = 0;
ok(call.copyCallFrameToHouseLine(SPACE, F.deviceId, { type: "space_call_qa_key", spaceId: SPACE, keyId: KEY7 }), "7 the key claim went on the house line");
ok(await until(() => got7.some((f) => f.type === "space_call_qa_meta" && f.keyId === KEY7)), "7 the node's meta reaches the questions");
ok(await until(() => bGot("space_call_qa_meta").some((f) => f.keyId === KEY7)), "7 … and the other");
const sealed7 = { v: 1, iv: "BBBBBBBBBBBBBBB/", ct: "QUJDRA==" };
call.copyCallFrameToHouseLine(SPACE, F.deviceId, { type: "space_call_qa_ask", spaceId: SPACE, keyId: KEY7, sealed: sealed7, anon: true });
ok(await until(() => bGot("space_call_qa_question").length === 1), "7 the anonymous question reaches the other over the node");
const q7 = bGot("space_call_qa_question")[0].question;
ok(q7.id === "qBBBBBBBBBBBBBBB_" && q7.by === null && !JSON.stringify(q7).includes(F.deviceId), "7 … named by its nonce, without the asker");
ok(await until(() => got7.some((f) => f.type === "space_call_qa_question" && f.question.mine === true)), "7 the asker's own view comes back as hers");
b.ws.send(JSON.stringify({ type: "space_call_qa_vote", spaceId: SPACE, id: q7.id, on: true }));
ok(await until(() => got7.some((f) => f.type === "space_call_qa_question" && f.question.votes === 1)), "7 the other's vote reaches the asker");
ok(call.takeHouseQuestionFrame("space_call_qa_question", false) && !call.takeHouseQuestionFrame("space_call_qa_question", true), "7 a node question counts only while the server's line is down");
ok(call.takeHouseQuestionFrame("space_call_qa_key_request", true) && call.takeHouseQuestionFrame("space_call_qa_key_share", true), "7 a key request or share always (the asker may reach us over the node only)");
off7();

console.log("8. 5714a: the join carries the cap ticket, never a self-said cap");
{
  const { setSessionToken } = await import("../src/app/auth/session-token.ts");
  setSessionToken("tok-8");
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => { asked.push({ url: String(u), init }); return new Response(JSON.stringify({ error: "admission_key_missing" }), { status: 503 }); };
  appJoins.length = 0;
  ok(call.joinCallOverHouseLine(SPACE, F.deviceId), "8 a join without a held ticket went");
  ok(await until(() => appJoins.length === 1), "8 … and reached the node");
  ok(!("capTicket" in appJoins[0]) && !("cap" in appJoins[0]), "8 … bare: no ticket, no self-said cap");
  ok(await until(() => asked.some((a) => a.url.endsWith("/call-cap-ticket") && a.init.headers["x-session-token"] === "tok-8")), "8 … and a ticket was asked for on the side, with the session");
  const ticket = { v: 1, device_id: F.deviceId, cap: 3, exp: Date.now() + 5 * 3600_000, signature: "c2ln" };
  localStorage.setItem(`aregoland.callCapTicket.v1.${F.deviceId}`, JSON.stringify(ticket));
  asked.length = 0;
  appJoins.length = 0;
  ok(call.joinCallOverHouseLine(SPACE, F.deviceId), "8 a join with a held ticket went");
  ok(await until(() => appJoins.length === 1), "8 … and reached the node");
  ok(JSON.stringify(appJoins[0].capTicket) === JSON.stringify(ticket) && !("cap" in appJoins[0]), "8 … carrying the ticket as it was signed, no cap beside it");
  await wait(100);
  ok(asked.length === 0, "8 … a ticket in its first half asks nobody");
  globalThis.fetch = realFetch;
}

console.log("9. 5764a: the call's relay from the node, never ours");
{
  call.forgetHouseRelays();
  relayAsks = 0;
  const r = await call.houseRelayFor(SPACE);
  ok(r?.via === "node", "9 a house with a line takes the node's relay");
  const turn = r.iceServers.find((x) => x.username);
  ok(r.iceServers.some((x) => x.urls.includes("stun:house.example.eu:3478")) && turn?.urls.includes("turns:house.example.eu:5349?transport=tcp") && !!turn.credential,
    "9 … its STUN and TURN with a credential, at the node's name");
  ok(!JSON.stringify(r).includes("aregoland"), "9 … nothing of ours in it");
  await call.houseRelayFor(SPACE);
  ok(relayAsks === 1, "9 a second call start takes the kept answer (one ask)");
  ok(await call.houseRelayFor("no-line-house") === null, "9 a house without a line: null (our relay until the cut)");
  ok(await call.houseRelayFor(null) === null, "9 no house: null");

  // the line comes back open: the kept answer is forgotten
  relayCfg = null; houseRelay = relayFor();
  line.stopHouseLines();
  await line.reconcileHouseLines();
  ok(await until(() => line.houseLineOpen(SPACE)), "9 the line is open again");
  relayAsks = 0;
  const none = await call.houseRelayFor(SPACE);
  ok(relayAsks === 1 && none.via === "none" && none.iceServers.length === 0, "9 after the reopen asked anew: a node without relay → none, no servers at all");

  // a silent node
  call.forgetHouseRelays();
  relayOn = false;
  const t0 = Date.now();
  const silent = await call.houseRelayFor(SPACE);
  ok(silent.via === "none" && silent.iceServers.length === 0 && Date.now() - t0 >= call.HOUSE_RELAY_WAIT_MS - 50, "9 a silent node: none after the wait");
  relayOn = true;
  relayAsks = 0;
  call.forgetHouseRelays();
  await call.houseRelayFor(SPACE);
  ok(relayAsks === 1, "9 … and the next call start asks again (a silent node is not kept)");

  // the answer read strictly
  const now = 1_000_000;
  const keep = call.readHouseRelayAnswer({ iceServers: [{ urls: ["turn:h.eu:3478"], username: "u", credential: "c" }], ttl: 3600 }, now);
  ok(keep.relay.via === "node" && keep.until === now + (3600 - call.HOUSE_RELAY_MARGIN_S) * 1000, "9 kept until ttl less the margin");
  ok(call.readHouseRelayAnswer({ iceServers: [{ urls: ["turn:h.eu:3478"] }], ttl: 3600 }, now).relay.via === "none", "9 a TURN without credential is none");
  ok(call.readHouseRelayAnswer({ iceServers: [{ urls: ["https://evil.example"], username: "u", credential: "c" }, { urls: "stun:h.eu" }], ttl: 3600 }, now).relay.via === "none", "9 no usable TURN (other schemes dropped) is none");
  ok(call.readHouseRelayAnswer({ error: "relay_unavailable" }, now).relay.via === "none", "9 relay_unavailable is none");

  // the call manager: never our relay for a house with a line; the SFU gets the node's servers
  const { readFileSync } = await import("node:fs");
  const mgr = readFileSync(new URL("../src/app/lib/space-call-manager.ts", import.meta.url), "utf8");
  const mesh = mgr.slice(mgr.indexOf("private async meshConfig("), mgr.indexOf("private async sfuRtcConfig("));
  ok(/const node = await houseRelayFor\(this\.spaceId\);\s*const iceServers = node \? node\.iceServers : await buildIceServers\(\);/.test(mesh),
    "9 meshConfig asks the node first and our relay only without a node line");
  ok((mgr.match(/buildIceServers\(/g) ?? []).length === 1, "9 our relay is asked nowhere else in the house call");
  ok((mgr.match(/\.connect\(url, token, await this\.sfuRtcConfig\(\)\)/g) ?? []).length === 2, "9 both SFU connects (start and move) get the node's servers");
}

line.stopHouseLines();
b.ws.close();
await srv.close();
finish();
