// 2702x — a house node that moderates the Wünsche, on the app's side and
// against the node's own code (daemon/wishes-crypto.js): the REAL modules.
//
// Held here:
//   • The sealed way works both directions between app and node (PWv1, the
//     one sealing door), and nobody else opens it.
//   • Only the FOUNDER's `node` record lets a node moderate; it never carries
//     a private key; switched off, the node's records are refused again.
//   • A node-signed record counts only with the key from that grant, only in
//     the node's own name, and only for the moderation kinds — never a vote.
//   • A `node_wishes` frame passes the inbox gate only as the server's own
//     frame (2702fh — it was dropped there before), is opened and taken; one
//     from a node without a grant is not. The node's records travel on in members' snapshots.
//   • The founder's member list for the node marks founder and moderators.
//   • Switching the node off reaches the node itself (3004), live or when it
//     asks after being offline; the real node then stops writing.
//   • The node decides as the app does (daemon/wishes-moderation.js against
//     space-wishes-moderation.ts): preview, reports queue, people, ladder.
//
// Run:  npx tsx tests/space-wishes-node.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.indexedDB = undefined;
// Answer notices are counted here (postAppNotification needs the browser's Notification).
const notices = [];
globalThis.Notification = class { constructor(title, opts) { notices.push({ title, ...opts }); } static permission = "granted"; };
// Sending is not under test here (no session, no network): its failure lines would only bury the result.
for (const level of ["error", "warn"]) {
  const real = console[level];
  console[level] = (...a) => { if (!String(a[0] ?? "").startsWith("[space-sync]")) real(...a); };
}


const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createWishWriteProof } = await import("../src/app/lib/space-wishes-signature.ts");
const {
  applyIncomingSpaceWishes, applyIncomingNodeWishes, readWishRecords, setWishNode, activeWishNode,
  wishNodeRoster, mayModerateWishes, isNodeId, nodeGrantId, verdictId,
} = await import("../src/app/lib/space-wishes.ts");
const { sealForNode, openFromNode } = await import("../src/app/lib/space-wishes-node.ts");
const { loadSpaces } = await import("../src/app/lib/spaces-domain.ts");
const { sealFor, openSealed, nodeProof } = await import("../daemon/wishes-crypto.js");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

async function makeIdentity() {
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}
async function actAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("cert-setup-failed");
}
async function nodeKeys() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
  return { priv: kp.privateKey, privJwk: await crypto.subtle.exportKey("jwk", kp.privateKey), pub: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } };
}

const founder = await makeIdentity();
const mod = await makeIdentity();
const anna = await makeIdentity();
const me = await makeIdentity();
const node = await nodeKeys();
const otherKey = await nodeKeys();
const NODE = "node-KZaregolandAbCd12";

const SPACE = "space-2702x";
const member = (id, role) => ({ deviceId: id.deviceId, displayName: role, role, roles: [role], joinedAt: "2026-01-01T00:00:00.000Z" });
store.set("aregoland_spaces", JSON.stringify([{
  id: SPACE, name: "Aregoland", founderId: founder.deviceId, createdAt: "2026-01-01T00:00:00.000Z",
  members: [member(founder, "founder"), member(mod, "moderator"), member(anna, "member"), member(me, "member")],
  customRoles: [{ id: "r1", name: "moderator", color: "blue", permissions: { moderateWishes: true } }],
  channels: [], rooms: [],
  features: { channels: false, rooms: false, tasks: false, events: false, news: false, timetable: false, absence: false, customRoles: true, fsk: true, publicVisibility: false, wishes: true },
}]));
const space = () => loadSpaces().find((s) => s.id === SPACE);
const iso = (ms) => new Date(ms).toISOString();
const T = Date.now() - 60_000;
const add = (kind, record) => ({ kind: "space-wishes", op: "add", space_id: SPACE, record_kind: kind, record, ts: iso(Date.now()) });
async function signed(id, kind, record) {
  await actAs(id);
  const proof = await createWishWriteProof(kind, record);
  if (!proof) throw new Error(`no proof for ${kind}`);
  return { ...record, writeProof: proof };
}
const grant = (moderates, at, by = founder) => ({ id: nodeGrantId(NODE), spaceId: SPACE, nodeId: NODE, nodeKeyJwk: node.pub, label: "Aregoland KZ", moderates, byId: by.deviceId, updatedAt: iso(at) });
async function receiveAs(meId, msg, sender) { await actAs(meId); await applyIncomingSpaceWishes(msg, { spaceId: SPACE, senderDeviceId: sender }); }
async function byNode(kind, rec, key = node.priv) { return { ...rec, writeProof: await nodeProof(key, NODE, kind, rec) }; }
const verdict = (item, at, status = "geplant") => ({ id: verdictId(item), spaceId: SPACE, itemId: item, itemKind: "wish", status, reason: "Ab November.", byId: NODE, updatedAt: iso(at) });

console.log("\n── the sealed way, app ⇄ node ──");
{
  ok(isNodeId(NODE) && !isNodeId(me.deviceId), "a node id is told apart from a device id");
  const enc = await sealForNode(NODE, node.pub, { op: "hallo" });
  ok((await openSealed(node.privJwk, NODE, enc))?.op === "hallo", "what the app seals to the node, the node opens (daemon/wishes-crypto.js)");
  const back = await sealFor(me.deviceId, me.idPub, { op: "zurück" });
  ok((await openFromNode(back, { deviceId: me.deviceId, privateKeyJwk: me.idPriv }))?.op === "zurück", "what the node seals to a member, the app opens");
  ok((await openFromNode(back, { deviceId: anna.deviceId, privateKeyJwk: anna.idPriv })) === null, "another member cannot open it");
}

console.log("\n── the founder's grant ──");
{
  await receiveAs(me, add("node", await signed(mod, "node", grant(true, T, mod))), mod.deviceId);
  ok(readWishRecords("node", SPACE).length === 0, "a grant written by a moderator → refused (founder only)");
  await receiveAs(me, add("node", await signed(founder, "node", grant(true, T))), founder.deviceId);
  ok(!!activeWishNode(space(), NODE) && mayModerateWishes(space(), NODE), "the founder's grant → the node moderates");
  const { nodeKeyJwk, ...noKey } = grant(true, T + 1);
  await receiveAs(me, add("node", await signed(founder, "node", { ...noKey, nodeKeyJwk: node.privJwk })), founder.deviceId);
  ok(!("d" in readWishRecords("node", SPACE)[0].nodeKeyJwk), "a grant carrying a private key → refused");
}

console.log("\n── what the node writes, on a member device ──");
{
  const v = await byNode("verdict", verdict("w1", T + 1000));
  await receiveAs(me, add("verdict", v), NODE);
  const got = readWishRecords("verdict", SPACE)[0];
  ok(got?.byId === NODE && got.status === "geplant", "the node's verdict, signed with its key → taken");
  await receiveAs(me, add("verdict", await byNode("verdict", verdict("w2", T + 1000), otherKey.priv)), NODE);
  ok(!readWishRecords("verdict", SPACE).some((x) => x.itemId === "w2"), "signed with another key → refused");
  await receiveAs(me, add("verdict", { ...v, status: "gebaut" }), NODE);
  ok(readWishRecords("verdict", SPACE)[0].status === "geplant", "changed after signing → refused");
  const ballot = { id: `ballot:${NODE}`, spaceId: SPACE, voterId: NODE, votes: { w1: "ja" }, updatedAt: iso(T + 1000) };
  await receiveAs(me, add("ballot", await byNode("ballot", ballot)), NODE);
  ok(readWishRecords("ballot", SPACE).length === 0, "a vote from the node → refused (it is not a person)");
  const inModsName = { ...verdict("w3", T + 1000), byId: mod.deviceId };
  await receiveAs(me, add("verdict", await byNode("verdict", inModsName)), NODE);
  ok(!readWishRecords("verdict", SPACE).some((x) => x.itemId === "w3"), "a verdict in a moderator's name signed by the node → refused");
  await receiveAs(me, { kind: "space-wishes", op: "snapshot", space_id: SPACE, records: { verdict: [await byNode("verdict", verdict("w4", T + 1000))] }, ts: iso(Date.now()) }, anna.deviceId);
  ok(readWishRecords("verdict", SPACE).some((x) => x.itemId === "w4"), "the node's verdict handed on in Anna's snapshot → taken (checked against its signer)");

  // 2702fh — the inbox gate first, as use-inbox-listener.ts runs it before every branch:
  // `node_wishes` counts only as the server's own frame; relayed, it never runs.
  const { admitInboxMessage } = await import("../src/app/lib/inbox-sender-proof.ts");
  ok(admitInboxMessage("node_wishes", { serverFrame: true }).pass, "the inbox gate lets a server-built node_wishes frame through");
  ok(!admitInboxMessage("node_wishes", {}).pass && !admitInboxMessage("node_wishes", { senderDeviceId: anna.deviceId }).pass,
    "… and drops one without the server's attestation (relayed by anyone)");
  // The frame path: sealed by the node, opened and taken by the app.
  await actAs(me);
  const enc = await sealFor(me.deviceId, me.idPub, add("verdict", await byNode("verdict", verdict("w5", T + 1000))));
  await applyIncomingNodeWishes({ space_id: SPACE, node_id: NODE, enc });
  ok(readWishRecords("verdict", SPACE).some((x) => x.itemId === "w5"), "a node_wishes frame → opened and taken");
  const encOther = await sealFor(me.deviceId, me.idPub, add("verdict", await byNode("verdict", verdict("w6", T + 1000))));
  await applyIncomingNodeWishes({ space_id: SPACE, node_id: "node-SomeoneElse12345", enc: encOther });
  ok(!readWishRecords("verdict", SPACE).some((x) => x.itemId === "w6"), "a frame stamped with a node the founder did not let moderate → nothing");

  await receiveAs(me, add("node", await signed(founder, "node", grant(false, T + 2000))), founder.deviceId);
  ok(!activeWishNode(space(), NODE), "the founder switches the node off");
  await receiveAs(me, add("verdict", await byNode("verdict", verdict("w7", T + 3000))), NODE);
  ok(!readWishRecords("verdict", SPACE).some((x) => x.itemId === "w7"), "after that its verdicts → refused");
}

console.log("\n── the founder's side ──");
{
  await actAs(founder);
  const r = await setWishNode(SPACE, { nodeId: NODE, nodeKeyJwk: { ...node.pub, key_ops: ["verify"] }, label: "  KZ  ", moderates: true });
  const g = readWishRecords("node", SPACE)[0];
  ok(r.ok && g.moderates && g.label === "KZ" && !!g.writeProof && Object.keys(g.nodeKeyJwk).sort().join() === "crv,kty,x,y",
    "setWishNode: signed, trimmed, only the public key parts");
  await actAs(anna);
  ok(!(await setWishNode(SPACE, { nodeId: NODE, nodeKeyJwk: node.pub, label: "Meins", moderates: false })).ok, "a plain member cannot set it");
  await actAs(founder);
  const roster = wishNodeRoster(space());
  const f = roster.find((m) => m.member_id === founder.deviceId);
  ok(roster.length === 4 && f.founder && f.moderator && roster.find((m) => m.member_id === mod.deviceId).moderator
    && !roster.find((m) => m.member_id === anna.deviceId).moderator, "the member list marks founder and moderators");
  ok(f.devices[0]?.device_id === founder.deviceId && f.devices[0].key_jwk.x === founder.idPub.x, "the founder's own device is on it with its key");
}

console.log("\n── the switch-off reaches the node (3004) ──");
{
  // The real way: what the founder's app posts to /space-node-send, opened by a
  // real node (daemon/wishes.js) as the server hands it on (from the founder).
  const { createRequire } = await import("node:module");
  const Database = createRequire(new URL("../daemon/package.json", import.meta.url))("better-sqlite3");
  const { createWishes } = await import("../daemon/wishes.js");
  const posted = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/space-node-send")) posted.push(JSON.parse(init.body));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  (await import("../src/app/auth/session-token.ts")).setSessionToken("tok-3004");
  const settle = async (n) => { for (let i = 0; i < 200 && posted.length < n; i++) await new Promise((r) => setTimeout(r, 10)); await new Promise((r) => setTimeout(r, 30)); };
  const makeNode = () => {
    const out = [];
    const w = createWishes({ db: new Database(":memory:"), nodeId: NODE, spaceId: SPACE, privateKeyJwk: node.privJwk, signKey: node.priv, send: (f) => { out.push(f); return true; } });
    return { w, out };
  };
  const deliver = async (n, bodies) => {
    for (const b of bodies) if (b.node_id === NODE) await n.w.handleFrame({ type: "node_wishes", space_id: SPACE, from: founder.deviceId, from_founder: true, enc: b.enc });
  };
  const hideTry = (n) => n.w.write("hide", { targetId: "w1", targetKind: "wish", hidden: true, reason: "Spam" });

  const online = makeNode();
  const offline = makeNode();
  await actAs(founder);
  posted.length = 0;
  ok((await setWishNode(SPACE, { nodeId: NODE, nodeKeyJwk: node.pub, label: "KZ", moderates: true })).ok, "the founder switches the node on");
  await settle(3);
  const onBodies = [...posted];
  await deliver(online, onBodies);
  await deliver(offline, onBodies);
  ok(online.w.status().moderating && (await hideTry(online)).ok, "the node has its grant and moderates");

  posted.length = 0;
  ok((await setWishNode(SPACE, { nodeId: NODE, nodeKeyJwk: node.pub, label: "KZ", moderates: false })).ok, "the founder switches the node off");
  await settle(1);
  ok(posted.some((b) => b.node_id === NODE && b.space_id === SPACE), "the switch-off is posted to that node");
  await deliver(online, posted);
  ok(!online.w.status().moderating, "the node takes it: its grant is off");
  const after = await hideTry(online);
  ok(!after.ok && after.error === "not_moderating", "… and it signs no more hides");

  // A node that was offline asks the founder on its next login; the founder's
  // device answers with the switched-off grant alone.
  offline.out.length = 0;
  await offline.w.requestFromFounder();
  const ask = offline.out.find((f) => f.target_user_id === founder.deviceId);
  posted.length = 0;
  await actAs(founder);
  await applyIncomingNodeWishes({ space_id: SPACE, node_id: NODE, enc: ask?.enc });
  await settle(1);
  const reply = await openSealed(node.privJwk, NODE, posted[0]?.enc ?? "");
  ok(reply?.op === "snapshot" && Object.keys(reply.records).join() === "node" && reply.records.node[0].moderates === false,
    "a switched-off node that asks gets the switched-off grant, nothing else");
  await deliver(offline, posted);
  ok(!offline.w.status().moderating, "… and stops moderating too");
  posted.length = 0;
  await actAs(me);
  await applyIncomingNodeWishes({ space_id: SPACE, node_id: NODE, enc: await sealFor(me.deviceId, me.idPub, { kind: "space-wishes", op: "request", space_id: SPACE, ts: iso(Date.now()) }) });
  await settle(0);
  ok(posted.length === 0, "a member who is not the founder does not answer it");
  globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
}

console.log("\n── a member's own wish goes straight to the node (3299u) ──");
{
  // Seen on dev (3299u): with the node switched on, a plain member's wish
  // reached the node only with the founder's next snapshot. Here: Anna holds
  // the founder's grant and writes a wish — it must be posted to the node.
  const posted = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/space-node-send")) posted.push(JSON.parse(init.body));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  };
  (await import("../src/app/auth/session-token.ts")).setSessionToken("tok-3299u");
  await receiveAs(anna, add("node", await signed(founder, "node", grant(true, Date.now()))), founder.deviceId);
  await actAs(anna);
  ok(!!activeWishNode(space(), NODE), "Anna holds the founder's grant: the node moderates");
  const { postWish, readWishRules } = await import("../src/app/lib/space-wishes.ts");
  const r = await postWish(SPACE, { text: "Mehr Kanäle bitte", category: readWishRules(SPACE).categories[0] });
  for (let i = 0; i < 200 && posted.length === 0; i++) await new Promise((res) => setTimeout(res, 10));
  ok(r.ok, `Anna's wish is written (${r.reason ?? "ok"})`);
  const toNode = posted.find((b) => b.node_id === NODE && b.space_id === SPACE);
  ok(!!toNode, "… and posted to the node at once, not only with the founder's next snapshot");
  const opened = toNode ? await openSealed(node.privJwk, NODE, toNode.enc) : null;
  ok(opened?.op === "add" && opened.record_kind === "wish" && opened.record.text === "Mehr Kanäle bitte", "the node opens it: Anna's wish");
  globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
}

console.log("\n── the node decides as the app does (2702y) ──");
{
  const M = await import("../daemon/wishes-moderation.js");
  const { previewWishDecision, wishReportQueue, wishSanctionPeople, suggestedLockDays } = await import("../src/app/lib/space-wishes-moderation.ts");
  const now = Date.now();
  const d = (target, person, offence, points, daysAgo, extra = {}) => ({
    id: `decision:${target}`, spaceId: SPACE, targetId: target, targetKind: "comment", personId: person, offence, outcome: "violation",
    points, decidedAt: iso(now - daysAgo * 86_400_000), expiresAt: iso(now + (90 - daysAgo) * 86_400_000), revoked: false, byId: founder.deviceId, updatedAt: iso(now - daysAgo * 86_400_000), ...extra,
  });
  const rep = (id, target, offence, reporter, at) => ({ id, spaceId: SPACE, targetId: target, targetKind: "comment", offence, reporterId: reporter, createdAt: iso(at), updatedAt: iso(at) });
  store.set("aregoland_space_wish_decisions", JSON.stringify([
    d("c1", anna.deviceId, "insult", 2, 10), d("c2", anna.deviceId, "spam", 1, 5), d("c3", mod.deviceId, "spam", 1, 100), d("c4", anna.deviceId, "spam", 1, 3, { revoked: true }),
  ]));
  store.set("aregoland_space_wish_reports", JSON.stringify([
    rep("r1", "c9", "spam", mod.deviceId, now - 5000), rep("r2", "c9", "insult", founder.deviceId, now - 4000), rep("r3", "c1", "insult", mod.deviceId, now - 20 * 86_400_000),
  ]));
  store.set("aregoland_space_wish_locks", JSON.stringify([{ id: `lock:${anna.deviceId}`, spaceId: SPACE, personId: anna.deviceId, setAt: iso(now - 3600_000), until: iso(now + 3 * 86_400_000), lifted: false, byId: founder.deviceId, updatedAt: iso(now) }]));
  store.set("aregoland_space_wish_rules", JSON.stringify([{ id: `rules:${SPACE}`, spaceId: SPACE, byId: founder.deviceId, spamPoints: 2, insultPoints: 3, windowDays: 60,
    ladder: [{ from: 3, days: 2 }, { from: 5, days: 14 }], banSuggestAt: 8, categories: ["Idee"], updatedAt: iso(now) }]));
  const recs = (kind) => readWishRecords(kind, SPACE);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const offence of ["spam", "insult"]) {
    const app = previewWishDecision(SPACE, anna.deviceId, offence, now);
    const nd = M.preview(recs, anna.deviceId, offence, now);
    ok(same(app, nd), `preview (${offence}) at the node = the app's: ${JSON.stringify(nd)}`);
  }
  const appQ = wishReportQueue(SPACE).map(({ reporters, ...g }) => g);
  const ndQ = M.reportQueue(recs).map(({ reporters, ...g }) => g);
  ok(same(appQ, ndQ), "reports queue at the node = the app's");
  const appP = wishSanctionPeople(SPACE, now);
  const ndP = M.sanctionPeople(recs, now).map(({ lockReason, suggestedDays, banSuggest, ...p }) => p);
  ok(same(appP, ndP), "people with points and locks at the node = the app's");
  ok(M.sanctionPeople(recs, now).every((p) => p.suggestedDays === suggestedLockDays(SPACE, p.personId, now)), "the suggested lock days = the app's");
  for (const pts of [0, 2, 3, 4, 5, 9]) {
    const { lockDaysFor } = await import("../src/app/lib/space-wishes-rules.ts");
    const r = M.readRules(recs);
    ok(M.lockDaysFor(pts, r) === lockDaysFor(pts, r), `ladder at ${pts} points: ${M.lockDaysFor(pts, r)} days, as the app`);
  }
}

console.log(failed ? `\n${failed} FAILED` : "\nall space-wishes node checks passed");
process.exit(failed ? 1 : 0);
