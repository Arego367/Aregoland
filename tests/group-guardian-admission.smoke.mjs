// A child under 12 in a group — via the guardian (1730).
//
// Aras (1703x): a child under 12 is taken into a group like anyone else; with a
// guardian the invitation goes to the guardian first and counts only after his
// yes. From 12 the child decides itself. The check sits on the RECEIVING side,
// on the child's own device — a group has no server in between (S2).
//
// WHAT IS DRIVEN HERE, WITH REAL MODULES AND REAL KEYS:
//
//  1. The question itself (`groupAdmission`) across the states the contact scan
//     tells apart — the template this rule copies (A13).
//  2. The invitation path (`group_announce`) CUT OUT OF THE HOOK, the same way
//     `group-move.smoke.mjs` does it: nothing re-typed. Child with guardian →
//     no group, invitation held, request to the guardian queued. Counter-probe:
//     the same invitation on a device that decides itself creates the group.
//  3. The guardian's yes, signed on a guardian device with its real key
//     (`approveGroupJoinForChild`), received by the real child handler
//     (`handleChildGroupJoinApproved`): before the yes outside, after it inside.
//     Counter-probes: a signature by someone not anchored as guardian, a
//     tampered group, an unconfirmed guardian — each leaves the child outside.
//  4. The first group message (bootstrap): the handler's question is
//     `mayJoinGroup`, read from the source (the message handler pulls in the
//     whole send pipeline and cannot be cut out like the event handler).
//  5. A group that already stands runs on: a child with guardian gets a re-add
//     into a KNOWN group without asking anyone.
//  6. Removed before the yes: the held invitation goes, a later yes creates no
//     group nobody writes to any more.
//
// Runs as:  npx tsx tests/group-guardian-admission.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { readFileSync } = await import("node:fs");
const ts = (await import("typescript")).default;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const aufnahme = await import("../src/app/lib/group-guardian-admission.ts");
const { askGuardianAboutGroup } = await import("../src/app/lib/group-invitation-apply.ts");
const gruppenModul = await import("../src/app/lib/menschen-group-members.ts");
const chatModul = await import("../src/app/lib/chats.ts");
const raumModul = await import("../src/app/lib/room-id.ts");
const ankerModul = await import("../src/app/lib/group-founder-binding.ts");
const entferntModul = await import("../src/app/lib/group-removal.ts");
const { followGroupMove, mayAnnounceGroupMove } = await import("../src/app/lib/group-move.ts");
const { getPeerIdFromRoomId, resolveGroupSenderName, ownShareableName } = await import("../src/app/lib/app-helpers.ts");
const { NO_NAME } = await import("../src/app/lib/shareable-name.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof } =
  await import("../src/app/lib/task-invitations.ts");
const { decideNotif } = await import("../src/app/lib/notif-gate.ts");
const { loadGuardianRelays } = await import("../src/app/lib/guardian-relay-outbox.ts");
const { loadGuardianDeliveries } = await import("../src/app/lib/guardian-delivery-outbox.ts");
const { approveGroupJoinForChild } = await import("../src/app/lib/group-join-approval.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

const ACCOUNT_KEY_STORE = "aregoland_account_key";
const FSK = (level, verified = level > 0) =>
  saveFsk({ level, verified, verifiedAt: verified ? "2026-01-01T00:00:00.000Z" : null, method: verified ? "parent" : null });

async function echtesGeraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}
async function neuesKonto() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() };
}

const MIA = await echtesGeraet("Mia");
const PAPA = await echtesGeraet("Papa");
const FREMD = await echtesGeraet("Fremd");
const EVA = "EVA-HANDY";
const EVA_KONTO = await neuesKonto();

/** Mia's device. `guardians` anchored, `confirmed` as the server said in auth_ok. */
function alsMia({ child = true, guardians = [PAPA.deviceId], confirmed = true, level = 6 } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    ...MIA, ...(child ? { is_child: true } : {}), guardians, ...(confirmed ? {} : { guardian_confirmed: false }),
  }));
  FSK(level);
}

// ── 1) The question ────────────────────────────────────────────────────────
alsMia();
ok(aufnahme.groupAdmission() === "guardian", "1a child on 6 with a confirmed guardian: the guardian decides");
alsMia({ confirmed: false });
ok(aufnahme.groupAdmission() === "none", "1b …with an UNCONFIRMED guardian: nobody who could say yes (1346)");
alsMia({ guardians: [] });
ok(aufnahme.groupAdmission() === "none", "1c child account without a guardian: like the scan, it stops");
alsMia({ level: 0 });
ok(aufnahme.groupAdmission() === "guardian", "1d child on 0 with guardian: the guardian decides (as with an incoming contact request)");
alsMia({ child: false, guardians: [], level: 0 });
FSK(0, false);
ok(aufnahme.groupAdmission() === "none", "1e fresh account, no proof: the wall holds (1358)");
alsMia({ child: false, guardians: [], level: 6 });
ok(aufnahme.groupAdmission() === "self", "1f own level 6, no guardian: decides itself, like the scan");
alsMia({ level: 12 });
ok(aufnahme.groupAdmission() === "self", "1g child on 12: decides itself");

// ── 2) The invitation path, cut out of the hook ────────────────────────────
function schneideEmpfangsWeg() {
  const quelle = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const marke = "manager.onGroupEvent(";
  const start = quelle.indexOf(marke);
  if (start < 0) return "";
  let tiefe = 0;
  for (let i = start + marke.length - 1; i < quelle.length; i++) {
    const c = quelle[i];
    if (c === "(") tiefe++;
    else if (c === ")" && --tiefe === 0) return quelle.slice(start + marke.length, i);
  }
  return "";
}
const empfangsQuelle = schneideEmpfangsWeg();
buehne(empfangsQuelle.length > 1000, "the event handler could be cut out of the hook");
const bausteine = {
  ...gruppenModul, ...chatModul, ...raumModul, ...ankerModul, ...entferntModul, ...aufnahme,
  askGuardianAboutGroup,
  loadIdentity, getPeerIdFromRoomId, resolveGroupSenderName, ownShareableName, NO_NAME, isSenderAccountBound, isSenderAccountProven,
  isSenderProvenByActorProof, decideNotif, followGroupMove, mayAnnounceGroupMove,
  setToast: () => {},
  setChatListVersion: () => {},
};
delete bausteine.default;
const empfange = new Function(
  ...Object.keys(bausteine),
  "return " + ts.transpileModule("(" + empfangsQuelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020 } })
    .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "") + ";",
)(...Object.values(bausteine));
buehne(typeof empfange === "function", "and could be compiled and built");

async function baueEinladung(gruppe, mitglieder, name = "Familie") {
  const merker = store.get(ACCOUNT_KEY_STORE);
  store.set(ACCOUNT_KEY_STORE, JSON.stringify(EVA_KONTO));
  const proof = await ankerModul.buildGroupFounderProof({ groupId: gruppe, founderMemberId: EVA, members: mitglieder });
  if (merker === undefined) store.delete(ACCOUNT_KEY_STORE); else store.set(ACCOUNT_KEY_STORE, merker);
  return {
    _t: "group_event", groupId: gruppe, action: "group_announce",
    groupMeta: { name, founderProof: proof },
    members: mitglieder, senderDeviceId: EVA, senderName: "Eva", ts: new Date().toISOString(),
  };
}
async function evasGruppe() {
  store.set(ACCOUNT_KEY_STORE, JSON.stringify(EVA_KONTO));
  const id = await ankerModul.generateBoundGroupId();
  store.delete(ACCOUNT_KEY_STORE);
  return id;
}
const raum = `${MIA.deviceId}:${EVA}`;
const mitglieder = [
  { deviceId: EVA, displayName: "Eva", role: "owner" },
  { deviceId: MIA.deviceId, displayName: "Mia", role: "member" },
  { deviceId: "LUKAS-HANDY", displayName: "Lukas", role: "member" },
];
const gruppeInDerGruppe = (g) => gruppenModul.loadGroupMeta(g) !== null
  || gruppenModul.loadGroupMembers(g).length > 0
  || chatModul.loadPersistedChats().some((c) => c.id === g);

alsMia();
const G1 = await evasGruppe();
buehne(raumModul.isBoundGroupId(G1), "Eva's group identifier is bound to her account");
store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId] }));
FSK(6);
await empfange(raum, await baueEinladung(G1, mitglieder));
await new Promise((r) => setTimeout(r, 50));
ok(!gruppeInDerGruppe(G1), "2a BEFORE the yes: no meta, no members, no chat card");
ok(aufnahme.heldGroupInvitation(G1)?.fromInvitation === true, "2b the invitation is held on the child device");
const bitte = loadGuardianRelays().find((i) => i.payload?.t === "group_join_request");
ok(bitte?.payload?.group_id === G1, "2c the request to the guardian is queued, for this group");
ok(bitte && !bitte.payload.members.some((m) => m.device_id === MIA.deviceId)
  && bitte.payload.members.some((m) => m.display_name === "Lukas"),
  "2d the guardian sees who else is in it — without the child itself");

// Counter-probe: the same invitation on a device that decides itself.
alsMia({ level: 12 });
const G2 = await evasGruppe();
store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId] }));
FSK(12);
await empfange(raum, await baueEinladung(G2, mitglieder));
ok(gruppeInDerGruppe(G2), "2e counter-probe: from 12 the same invitation creates the group at once");
ok(!loadGuardianRelays().some((i) => i.payload?.t === "group_join_request"), "2f …and nobody is asked");

// Counter-probe: child account without a guardian — nothing, and nobody asked.
alsMia({ guardians: [] });
const G3 = await evasGruppe();
store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [] }));
FSK(6);
await empfange(raum, await baueEinladung(G3, mitglieder));
ok(!gruppeInDerGruppe(G3) && !loadGuardianRelays().length, "2g no guardian: no group and no request into the void");

// ── 3) The guardian's yes ──────────────────────────────────────────────────
/** Everything Mia's device holds after the invitation, to replay the yes on. */
async function miaMitGehaltenerEinladung({ confirmed = true } = {}) {
  store.clear();
  const g = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify({
    ...MIA, is_child: true, guardians: [PAPA.deviceId], ...(confirmed ? {} : { guardian_confirmed: false }),
  }));
  FSK(6);
  // Hold as the path does (driven in 2); the confirmed flag decides only the yes.
  aufnahme.holdGroupInvitation({
    groupId: g, name: "Familie", members: mitglieder,
    founderProof: (await baueEinladung(g, mitglieder)).groupMeta.founderProof,
    senderDeviceId: EVA, fromInvitation: true, heldAt: Date.now(),
  });
  return { g, snapshot: new Map(store) };
}
/** The yes as the guardian device sends it — built by the real function. */
async function jaVon(signer, childId, groupId) {
  const zurueck = new Map(store);
  store.clear();
  store.set("aregoland_identity", JSON.stringify(signer));
  const held = await approveGroupJoinForChild({ identity: signer, childId, groupId, groupName: "Familie" });
  const item = loadGuardianDeliveries().find((i) => i.message?.type === "child_group_join_approved");
  store.clear();
  for (const [k, v] of zurueck) store.set(k, v);
  return { held, message: item?.message };
}
function kindHandler() {
  return createChildActionHandlers({
    identity: loadIdentity(),
    manager: {},
    updateContactStatus: () => {},
    setContactsVersion: () => {},
    setChatListVersion: () => {},
  });
}

{
  const { g } = await miaMitGehaltenerEinladung();
  const ja = await jaVon(PAPA, MIA.deviceId, g);
  ok(ja.held && ja.message, "3a the guardian device holds its signed yes for the child");
  ok(!gruppeInDerGruppe(g), "3b still outside before the yes arrives");
  await kindHandler().handleChildGroupJoinApproved(ja.message);
  ok(gruppenModul.loadGroupMeta(g)?.name === "Familie", "3c AFTER the yes: the group is there");
  ok(gruppenModul.loadGroupMembers(g).some((m) => m.deviceId === EVA && m.role === "owner"),
    "3d …with its founder as owner (proof checked again at apply)");
  ok(chatModul.loadPersistedChats().some((c) => c.id === g), "3e …and in the chat list");
  ok(aufnahme.heldGroupInvitation(g) === null, "3f the held invitation is used up");
}
{
  const { g } = await miaMitGehaltenerEinladung();
  const ja = await jaVon(FREMD, MIA.deviceId, g);
  await kindHandler().handleChildGroupJoinApproved(ja.message);
  ok(!gruppeInDerGruppe(g), "3g a validly signed yes by someone NOT anchored as guardian: outside");
}
{
  const { g } = await miaMitGehaltenerEinladung();
  const ja = await jaVon(PAPA, MIA.deviceId, g);
  const other = await evasGruppe();
  await kindHandler().handleChildGroupJoinApproved({ ...ja.message, group_id: other });
  ok(!gruppeInDerGruppe(g) && !aufnahme.isGroupAdmittedByGuardian(other),
    "3h the guardian's signature moved onto another group: outside, nothing admitted");
}
{
  const { g } = await miaMitGehaltenerEinladung({ confirmed: false });
  const ja = await jaVon(PAPA, MIA.deviceId, g);
  await kindHandler().handleChildGroupJoinApproved(ja.message);
  ok(!gruppeInDerGruppe(g), "3i the anchored guardian is not confirmed: his yes does not count (1346)");
}
{
  const { g } = await miaMitGehaltenerEinladung();
  const ja = await jaVon(PAPA, "someone-else-entirely-000", g);
  await kindHandler().handleChildGroupJoinApproved({ ...ja.message, child_id: MIA.deviceId });
  ok(!gruppeInDerGruppe(g), "3j a yes signed for ANOTHER child: outside");
}

// ── 4) The first group message ─────────────────────────────────────────────
{
  const quelle = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const ab = quelle.indexOf("manager.onGroupMessage(");
  const bis = quelle.indexOf("manager.onGroupEvent(");
  const zweig = quelle.slice(ab, bis);
  ok(ab > 0 && bis > ab, "4a stage: the message handler is found");
  ok(/const mayBootstrap = mayJoinGroup\(msg\.groupId\);/.test(zweig)
    && /allowBootstrap: mayBootstrap \}/.test(zweig),
    "4b the bootstrap asks the SAME question as the invitation (`mayJoinGroup`)");
  ok(!/allowBootstrap:\s*true\s*\}\)\)\s*return/.test(zweig) && !/mayTakePartInGroups|hasFskFor/.test(zweig),
    "4c counter-probe: no second, level-only or open question on that path");
}
// And the lever the bootstrap question feeds, driven: an empty authority is refused
// without the yes and accepted with it.
{
  const { isGroupMessageSenderAuthorized } = await import("../src/app/lib/group-message-guard.ts");
  alsMia();
  const g = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId] }));
  FSK(6);
  const frage = () => isGroupMessageSenderAuthorized({
    transportPeer: EVA, senderDeviceId: EVA, priorMembers: [], broughtMembers: mitglieder,
    allowBootstrap: aufnahme.mayJoinGroup(g),
  });
  ok(frage() === false, "4d without the yes the first message creates nothing");
  aufnahme.markGroupAdmittedByGuardian(g);
  ok(frage() === true, "4e with the yes it may");
}

// ── 5) A group that already stands runs on ─────────────────────────────────
{
  alsMia();
  const g = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId] }));
  FSK(6);
  gruppenModul.saveGroupMeta({ id: g, name: "Familie", createdAt: "2026-01-01T00:00:00.000Z" });
  gruppenModul.saveGroupMembers(g, [{ deviceId: EVA, displayName: "Eva", role: "owner" }]);
  await empfange(raum, await baueEinladung(g, mitglieder, "Familie neu"));
  ok(gruppenModul.loadGroupMembers(g).some((m) => m.deviceId === "LUKAS-HANDY"),
    "5a known group: the re-add heals without asking anyone");
  ok(!loadGuardianRelays().some((i) => i.payload?.t === "group_join_request") && aufnahme.heldGroupInvitation(g) === null,
    "5b …no request, nothing held");
}

// ── 6) Removed before the yes ──────────────────────────────────────────────
{
  const { g } = await miaMitGehaltenerEinladung();
  await empfange(raum, {
    _t: "group_event", groupId: g, action: "member_removed", memberDeviceId: MIA.deviceId,
    senderDeviceId: EVA, senderName: "Eva", ts: new Date().toISOString(),
  });
  ok(aufnahme.heldGroupInvitation(g) === null, "6a the founder removes the child before the yes: the held invitation goes");
  const ja = await jaVon(PAPA, MIA.deviceId, g);
  await kindHandler().handleChildGroupJoinApproved(ja.message);
  ok(!gruppeInDerGruppe(g), "6b a later yes creates no group nobody writes to any more");
}
{
  const { g } = await miaMitGehaltenerEinladung();
  await empfange(`${MIA.deviceId}:LUKAS-HANDY`, {
    _t: "group_event", groupId: g, action: "member_removed", memberDeviceId: MIA.deviceId,
    senderDeviceId: "LUKAS-HANDY", senderName: "Lukas", ts: new Date().toISOString(),
  });
  ok(aufnahme.heldGroupInvitation(g) !== null, "6c counter-probe: a plain member cannot throw the invitation away");
}

console.log(`\ngroup-guardian-admission.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
