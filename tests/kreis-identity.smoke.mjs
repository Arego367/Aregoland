// 3301 (H5c1, rule A — CEO 3301bh) — a Kreis group knows the person as ONE own
// identity, and everything that goes into it goes as that identity.
//
//   1. Which identity a group knows: the page for the page's groups, the
//      profile for a group whose member is the profile's device, NOBODY for a
//      profile's group whose keys are not on this device; the group row is
//      tagged with the profile and keeps it when the profile is taken out.
//   2. A group the profile founds is bound to the PROFILE's account key: its
//      id's anchor and its founder proof carry the profile's key, never the
//      page's, and the proof verifies.
//   3. A profile's other device acting in the group proves itself with the
//      profile's account key and the sibling's cert — the page's key and
//      roster never stand in it.
//   4. The real group send (App.tsx `sendP2PMessage`): a message into the
//      profile's group goes from the profile's device over the profile's
//      rooms with the profile's nickname — nothing of the page in the packet;
//      a message into the page's group goes as the page; into a group nobody
//      here may speak in, nothing goes.
//   5. Ownership and the handover are the profile's: the profile is the owner
//      of its group, it is not its own successor, and the handover is signed
//      with the profile's key.
//   6. Hidden: the profile hidden, its group leaves the Kreis count and is a
//      hidden conversation.
//
// Runs as:  npx tsx tests/kreis-identity.smoke.mjs

import ts from "typescript";
import { cut, drive, settle } from "./harness/source-reader.mjs";

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const canon = (j) => JSON.stringify({ kty: j?.kty, crv: j?.crv, x: j?.x, y: j?.y });

// 3642x: the Kreis count (6.) is card 11's, in the core's cards module — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, signData } = await import("../src/app/auth/crypto.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const kreis = await import("../src/app/lib/identities/kreis-identity.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const groups = await import("../src/app/lib/menschen-group-members.ts");
const binding = await import("../src/app/lib/group-founder-binding.ts");
const actor = await import("../src/app/lib/group-actor-proof.ts");
const ownership = await import("../src/app/lib/group-ownership.ts");
const chats = await import("../src/app/lib/chats.ts");
const ended = await import("../src/app/lib/group-membership-ended.ts");
const helpers = await import("../src/app/lib/app-helpers.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

// The page K with its account key; the profile P (Pia) on this device; its
// second device P2; a member X.
const K = await makeKeys();
ls.set("aregoland_identity", JSON.stringify({
  deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk,
  createdAt: "2026-10-15T00:00:00Z", keyType: "jwk", isMainDevice: true,
}));
const mainAccount = await accountKey.ensureAccountKey();
await cert.ensureAccountKeyCert({ allowTouch: true });
const P = await makeKeys();
const P2 = await makeKeys();
const X = await makeKeys();
keysStore.writeIdentityKeys({
  identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk,
  eudiHash: "h", profileRoot: P.deviceId, accountSecret: null,
});
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId, P2.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
await cert.ensureAccountKeyCert({ allowTouch: false }, P.deviceId);
const pPub = accountKey.getAccountPublicKeyJwk(P.deviceId);
const p2Cert = await signData({ keyType: "jwk", privateKeyJwk: P2.privateKeyJwk }, cert.accountKeyCertPayload(pPub));
const now = keysStore.readIdentityKeys("profile-P");
keysStore.writeIdentityKeys({ ...now, siblingCerts: [{ deviceId: P2.deviceId, publicKeyJwk: P2.publicKeyJwk, pub: canon(pPub), cert: p2Cert }] });
ok(!!pPub && canon(pPub) !== canon(mainAccount.publicKeyJwk), "setup: the profile has its own account key");

// ── 1. ───────────────────────────────────────────────────────────────────────
const pageGroup = await groups.createGroup({ name: "Familie", owner: { deviceId: K.deviceId, displayName: "Anna" }, members: [{ deviceId: X.deviceId, displayName: "Xaver" }] });
const profGroup = await groups.createGroup({ name: "Schach", owner: { deviceId: P.deviceId, displayName: "Pia" }, members: [{ deviceId: X.deviceId, displayName: "Xaver" }] });
const p2Group = "group-p2-only-0001";
groups.saveGroupMeta({ id: p2Group, name: "Turnier", createdAt: "2026-10-15T00:00:00Z" });
groups.saveGroupMembers(p2Group, [{ deviceId: X.deviceId, displayName: "Xaver", role: "owner" }, { deviceId: P2.deviceId, displayName: "Pia", role: "member" }]);
const strangerGroup = "group-q-0001";
groups.saveGroupMeta({ id: strangerGroup, name: "Fremd", createdAt: "2026-10-15T00:00:00Z" });
groups.saveGroupMembers(strangerGroup, [{ deviceId: X.deviceId, displayName: "Xaver", role: "owner" }, { deviceId: "AC-QQQQ-1111-2222-3333-4444-0000", displayName: "Q", role: "member" }]);
registry.putIdentity({ id: "profile-Q", deviceIds: ["AC-QQQQ-1111-2222-3333-4444-0000"], alId: null, nickname: "Quinn", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });

ok(kreis.kreisDeviceId(pageGroup.id) === K.deviceId, "1: the page's group knows the page");
ok(kreis.kreisDeviceId(profGroup.id) === P.deviceId && kreis.kreisIdentityId(profGroup.id) === "profile-P", "1: the profile's group knows the profile");
ok(kreis.kreisDeviceId(p2Group) === P.deviceId, "1: a group with the profile's other device knows the profile");
ok(kreis.kreisIdentity(strangerGroup) === null, "1: a profile's group without its keys here: nobody may speak");
chats.savePersistedChat({ id: profGroup.id, name: "Schach", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 2, roomId: profGroup.id });
chats.savePersistedChat({ id: pageGroup.id, name: "Familie", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 1, roomId: pageGroup.id });
const rows = chats.loadPersistedChats();
ok(rows.find((c) => c.id === profGroup.id)?.identityId === "profile-P" && !rows.find((c) => c.id === pageGroup.id)?.identityId,
  "1: the profile's group row is tagged with the profile, the page's is not");

// ── 2. ───────────────────────────────────────────────────────────────────────
ok(binding.founderAnchorOf(profGroup.id) === await binding.accountKeyAnchor(pPub), "2: the profile's group id is anchored in the profile's account key");
ok(binding.founderAnchorOf(pageGroup.id) === await binding.accountKeyAnchor(mainAccount.publicKeyJwk), "2: the page's in the page's");
const fp = groups.loadGroupMeta(profGroup.id)?.founderProof;
ok(canon(fp?.founder_account_key_jwk) === canon(pPub) && !JSON.stringify(fp).includes(canon(mainAccount.publicKeyJwk).slice(10, 40)),
  "2: its founder proof carries the profile's key, not the page's");
ok(!!(await binding.verifyGroupFounderProof(fp, profGroup.id)), "2: and verifies");

// ── 3. ───────────────────────────────────────────────────────────────────────
actor.resetGroupActorProofCacheForTests();
const proof = await actor.buildGroupActorProof(p2Group);
ok(proof?.memberId === P2.deviceId && canon(proof?.accountKeyJwk) === canon(pPub), "3: acting for the profile's entry with the profile's account key");
ok(await actor.verifyGroupActorProof(proof) === P.deviceId, "3: the proof verifies, the actor is this device under the profile");
ok(!JSON.stringify(proof).includes(K.deviceId) && !JSON.stringify(proof).includes(mainAccount.publicKeyJwk.x),
  "3: nothing of the page in it");
ok(await actor.buildGroupActorProof(profGroup.id) === null, "3: in its own group the profile's device needs no proof");

// ── 4. ───────────────────────────────────────────────────────────────────────
const sf = ts.createSourceFile("App.tsx", (await import("node:fs")).readFileSync("src/app/App.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const handler = cut("src/app/App.tsx", (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
  && n.parent.expression.getText?.() === "useCallback" && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === "sendP2PMessage");
void sf;
ok(!!handler.node, "4: stage — sendP2PMessage is cut out of App.tsx");
const gate = await import("../src/app/lib/own-name-gate.ts");
async function send(groupId) {
  const delivered = [];
  const packets = [];
  const scope = {
    activeChatDataRef: { current: { id: groupId, isGroup: true, roomId: groupId, name: "G" } },
    identity: JSON.parse(ls.get("aregoland_identity")),
    loadIdentity: () => JSON.parse(ls.get("aregoland_identity")),
    isGroupId: (id) => id.startsWith("group") || id.startsWith("gb"),
    kreisIdentity: kreis.kreisIdentity,
    groupMembershipEnded: ended.groupMembershipEnded,
    loadGroupMembers: groups.loadGroupMembers,
    buildGroupRecipients: helpers.buildGroupRecipients,
    buildGroupContentRecipients: helpers.buildGroupContentRecipients,
    ownShareableNameAs: helpers.ownShareableNameAs,
    ownShareableName: helpers.ownShareableName,
    ownNameTo: gate.ownNameTo, // 3005e: senderName per member
    groupWireMeta: () => ({}),
    deliver: async (kind, req, how) => {
      delivered.push({ kind, req });
      for (const deviceId of req.anchors) await how.send({ deviceId, room: deriveRoomId(req.fromDeviceId, deviceId), roomId: deriveRoomId(req.fromDeviceId, deviceId) });
      return { delivered: true };
    },
    manager: { sendGroupText: async (g) => { packets.push(g); return [{ delivered: true }]; }, peerSupportsGroupAck: () => true },
    markCircleSendAwayIfNothingLies: () => {},
    console: { log() {}, warn() {}, error() {} },
  };
  const fn = drive(handler.text, scope).value;
  const result = await fn("hallo", "m-" + groupId);
  await settle();
  return { result, delivered, packets };
}
const r1 = await send(profGroup.id);
const pk = r1.packets[0];
ok(r1.delivered[0]?.req.fromDeviceId === P.deviceId && pk?.senderDeviceId === P.deviceId && pk?.senderName === "Pia",
  "4: a message into the profile's group goes from the profile's device, with its nickname");
ok(pk?.perMemberRoomIds?.[0]?.room === deriveRoomId(P.deviceId, X.deviceId), "4: over the profile's room to the member");
ok(!JSON.stringify(r1).includes(K.deviceId) && !JSON.stringify(r1).includes("Anna"), "4: nothing of the page in it");
const r2 = await send(pageGroup.id);
ok(r2.packets[0]?.senderDeviceId === K.deviceId && r2.delivered[0]?.req.fromDeviceId === K.deviceId, "4: a message into the page's group goes as the page");
const r3 = await send(strangerGroup);
ok(r3.result === false && r3.packets.length === 0, "4: into a group nobody here may speak in, nothing goes");

// ── 5. ───────────────────────────────────────────────────────────────────────
ok((await ownership.groupOwnership(profGroup.id, K.deviceId)).mine === true, "5: the profile owns its group (asked with the page's id)");
ok(ownership.successorCandidates(profGroup.id, K.deviceId).every((m) => m.deviceId !== P.deviceId), "5: the profile is not its own successor");
const chain = await ownership.buildOwnerHandover(profGroup.id, K.deviceId, X.deviceId);
ok(Array.isArray(chain) && canon(chain.at(-1)?.account_key_jwk) === canon(pPub) && chain.at(-1)?.from_member_id === P.deviceId,
  "5: the handover is signed by the profile's key, from the profile's entry");

// ── 1 (taken out). ───────────────────────────────────────────────────────────
groups.saveGroupMembers(profGroup.id, [{ deviceId: X.deviceId, displayName: "Xaver", role: "owner" }]);
groups.saveGroupMeta({ ...groups.loadGroupMeta(profGroup.id), membershipEndedAt: Date.now() });
ok(kreis.kreisDeviceId(profGroup.id) === P.deviceId, "1: taken out, the group still knows the profile (row tag) — never the page");
ok(ended.groupMembershipEnded(profGroup.id) === true, "1: and the profile's membership counts as ended");
const r4 = await send(profGroup.id);
ok(r4.result === false && r4.packets.length === 0, "1: so nothing goes into it");

// ── 6. ───────────────────────────────────────────────────────────────────────
const before = chats.getGroupUnread();
registry.updateIdentity("profile-P", { hidden: true });
const { isHiddenConversation } = await import("../src/app/lib/identities/hidden-identities.ts");
ok(isHiddenConversation(chats.loadPersistedChats().find((c) => c.id === profGroup.id)) && before === 3 && chats.getGroupUnread() === 1,
  "6: hidden, its group is a hidden conversation and leaves the Kreis count");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
