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
//  4. The first group message (bootstrap): the message handler CUT out of the
//     hook and driven (2373) — before the yes it stops with the guardian's
//     reason, after the yes it goes on. What it pulls in beyond this question
//     (the send pipeline) is a recording stub.
//  5. A group that already stands runs on: a child with guardian gets a re-add
//     into a KNOWN group without asking anyone.
//  6. Removed before the yes: the held invitation goes, a later yes creates no
//     group nobody writes to any more.
//  7. CREATING a group asks the same question: under 12 with a guardian a wish
//     is held and nothing that looks like a group exists; the signed yes is
//     bound to name and members and creates exactly that, once. Counter-probes:
//     another list, another name, a stranger's signature, an unconfirmed
//     guardian, a withdrawn wish, too many members.
//  8. The FOURTH way — a group the account's own devices bring through the
//     device sync — asks the same question; the guardian's yes travels with it.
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
const { parkGroupInvitation, drainHeldGroupInvitations, admitIfInvitedByGuardian } = await import("../src/app/lib/group-invitation-apply.ts");
const gruppenModul = await import("../src/app/lib/menschen-group-members.ts");
const chatModul = await import("../src/app/lib/chats.ts");
const raumModul = await import("../src/app/lib/room-id.ts");
const ankerModul = await import("../src/app/lib/group-founder-binding.ts");
const entferntModul = await import("../src/app/lib/group-removal.ts");
const { followGroupMove, mayAnnounceGroupMove } = await import("../src/app/lib/group-move.ts");
const { getPeerIdFromRoomId, resolveGroupSenderName, ownShareableName, ownShareableNameAs } = await import("../src/app/lib/app-helpers.ts");
const { NO_NAME } = await import("../src/app/lib/shareable-name.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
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
    ...MIA, ...(child ? { is_child: true } : {}), guardians, guardian_confirmed: confirmed,
  }));
  FSK(level);
}

// ── 1) The question ────────────────────────────────────────────────────────
alsMia();
ok(aufnahme.groupAdmission() === "guardian", "1a child on 6 with a confirmed guardian: the guardian decides");
alsMia({ confirmed: false });
ok(aufnahme.groupAdmission() === "none", "1b …with an UNCONFIRMED guardian: nobody who could say yes (1346)");
{
  // 1730u: the field ABSENT — a device that never had a proven `auth_ok`. It is
  // an answer nobody gave, and that is a no (S10), not a „confirmed".
  alsMia();
  const id = JSON.parse(store.get("aregoland_identity"));
  delete id.guardian_confirmed;
  store.set("aregoland_identity", JSON.stringify(id));
  ok(aufnahme.groupAdmission() === "none", "1b2 …with the confirmation ABSENT: no, not a confirmed one (S10)");
}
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
  parkGroupInvitation, admitIfInvitedByGuardian,
  // 1758m: the handler answers with a receipt verdict (1844) — its reasons live in `receipt-verdict.ts`.
  ...(await import("../src/app/lib/receipt-verdict.ts")),
  loadIdentity, ownIdentityForRoom, getPeerIdFromRoomId, resolveGroupSenderName, ownShareableName, ownShareableNameAs, NO_NAME, isSenderAccountBound, isSenderAccountProven,
  isSenderProvenByActorProof, decideNotif, followGroupMove, mayAnnounceGroupMove,
  // 3509s: the invitation records whether a contact brought the group here.
  isUnknownSender: (await import("../src/app/lib/menschen-unknown.ts")).isUnknownSender,
  setToast: () => {},
  setChatListVersion: () => {},
  // 2038: der Ablehnungs-Zweig fragt nach der Uhr und nach einer vorhandenen
  // Zeile und merkt sich das Ergebnis — alle drei in den Geltungsbereich.
  hasLocalRowFor: (await import("../src/app/lib/app-helpers.ts")).hasLocalRowFor,
  ...(await import("../src/app/lib/group-invite-uncheckable.ts")),
  ...(await import("../src/app/lib/diagnostics.ts")),
  // 2820a: the handler stamps receipts with the device clock (`clockStamp`).
  ...(await import("../src/app/lib/clock-format.ts")),
  // 0.1.78: the invitation path asks whether I was taken out (toast on return).
  groupMembershipEnded: (await import("../src/app/lib/group-membership-ended.ts")).groupMembershipEnded,
  showAppToast: () => {}, i18n: { t: (k) => k },
  // 2950s: the receiver checks a group picture and name from the wire.
  ...(await import("../src/app/lib/group-avatar.ts")),
  // 3382ap: the receiver takes the owner's areas state riding on the group meta.
  ...(await import("../src/app/lib/group-area-gate.ts")),
  // 5192: a group new here asks its members for what it holds.
  ...(await import("../src/app/lib/group-catch-up.ts")),
  // 2950e: a group I was taken out of asks the admission question again.
  ...(await import("../src/app/lib/group-membership-ended.ts")),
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
store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
FSK(6);
await empfange(raum, await baueEinladung(G1, mitglieder));
// Fixed wait on purpose: absence check (2a) — no group may appear in this window.
// 2b/2c need no wait: `empfange` resolves after it held and asked (2585, measured).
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
store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
FSK(12);
await empfange(raum, await baueEinladung(G2, mitglieder));
ok(gruppeInDerGruppe(G2), "2e counter-probe: from 12 the same invitation creates the group at once");
ok(!loadGuardianRelays().some((i) => i.payload?.t === "group_join_request"), "2f …and nobody is asked");

// Nobody who could answer (`none`): still no group and no request into the
// void — but the invitation is HELD, not thrown away (1950). Before that it
// ended here with nothing: no group, nothing held, nobody asked. The invited
// person saw nothing and no guardian was ever shown anything (**P16**) — which
// is exactly what was reported at 1950 and measured at this line.
alsMia({ guardians: [] });
const G3 = await evasGruppe();
store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [] }));
FSK(6);
await empfange(raum, await baueEinladung(G3, mitglieder));
ok(!gruppeInDerGruppe(G3) && !loadGuardianRelays().length, "2g no guardian: no group and no request into the void");
ok(aufnahme.heldGroupInvitation(G3)?.fromInvitation === true && aufnahme.heldGroupInvitation(G3)?.guardianAsked !== true,
  "2h …and it is held, marked as not asked — nothing vanishes (1950)");

// The wall for an account that went through neither door holds the same way.
{
  store.clear();
  const G3b = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify(MIA));
  FSK(0, false);
  buehne(aufnahme.groupAdmission() === "none", "stage: a fresh account without any proof answers `none`");
  await empfange(raum, await baueEinladung(G3b, mitglieder));
  ok(!gruppeInDerGruppe(G3b), "2i fresh account without any proof: still no group");
  ok(aufnahme.heldGroupInvitation(G3b) !== null && !loadGuardianRelays().length,
    "2j …held all the same, and nobody is asked into the void");
}

// And the held invitation is picked up the moment somebody CAN answer — that
// is what makes holding more than a storage cost (**P17**).
{
  store.clear();
  const G3c = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [] }));
  FSK(6);
  await empfange(raum, await baueEinladung(G3c, mitglieder));
  buehne(aufnahme.heldGroupInvitation(G3c) !== null, "stage: the invitation is held with nobody to ask");
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
  await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
  ok(loadGuardianRelays().some((i) => i.payload?.t === "group_join_request" && i.payload?.group_id === G3c),
    "2k a guardian is linked afterwards: he is asked about the held invitation");
  ok(!gruppeInDerGruppe(G3c), "2l …and the group still does not exist before his yes");
  ok(aufnahme.heldGroupInvitation(G3c)?.guardianAsked === true, "2m …marked as asked, so the next start does not ask again");
}
{
  store.clear();
  const G3d = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify(MIA));
  FSK(0, false);
  await empfange(raum, await baueEinladung(G3d, mitglieder));
  buehne(aufnahme.heldGroupInvitation(G3d) !== null, "stage: the invitation is held behind the wall");
  FSK(16);
  const applied = await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
  ok(applied.length === 1 && gruppeInDerGruppe(G3d),
    "2n the person goes through a door afterwards: the held invitation becomes the group");
  ok(aufnahme.heldGroupInvitation(G3d) === null, "2o …and is used up");
}

// 3329ar — THE GUARDIAN'S OWN INVITATION IS HIS YES (Aras: „wenn ich als
// Elternteil das mache, wieso muss ich es nochmal zustimmen?"). Invited by an
// anchored guardian over his own line: the group is there at once, nothing is
// held, nobody is asked. Not confirmed (1346): held as before.
{
  const { addGuardianAnchor } = await import("../src/app/lib/guardian-anchors.ts");
  const papaRaum = `${MIA.deviceId}:${PAPA.deviceId}`;
  const vonPapa = async (g) => ({ ...(await baueEinladung(g, [...mitglieder, { deviceId: PAPA.deviceId, displayName: "Papa", role: "member" }])), senderDeviceId: PAPA.deviceId, senderName: "Papa" });
  alsMia();
  buehne(addGuardianAnchor(PAPA.deviceId), "stage: Papa is anchored on Mia's device");
  const G = await evasGruppe();
  await empfange(papaRaum, await vonPapa(G));
  ok(gruppeInDerGruppe(G), "2p invited by her own guardian: the group is there at once (3329ar)");
  ok(aufnahme.heldGroupInvitation(G) === null && !loadGuardianRelays().some((i) => i.payload?.t === "group_join_request"),
    "2q …nothing held and nobody asked — no second confirmation");
  ok(aufnahme.isGroupAdmittedByGuardian(G), "2r …and his yes is stored like a signed one (it travels to her other devices)");

  alsMia({ confirmed: false });
  addGuardianAnchor(PAPA.deviceId);
  const G2b = await evasGruppe();
  await empfange(papaRaum, await vonPapa(G2b));
  ok(!gruppeInDerGruppe(G2b) && aufnahme.heldGroupInvitation(G2b) !== null,
    "2s a guardian the server has not confirmed: his invitation is held like anybody's (1346)");

  // An invitation from Papa parked before this rule (Mia's two in 3329) goes in at the next drain.
  alsMia();
  addGuardianAnchor(PAPA.deviceId);
  const G2c = await evasGruppe();
  aufnahme.holdGroupInvitation({
    groupId: G2c, name: "Familie", members: mitglieder,
    founderProof: (await baueEinladung(G2c, mitglieder)).groupMeta.founderProof,
    senderDeviceId: PAPA.deviceId, fromInvitation: true, heldAt: Date.now(), guardianAsked: true,
  });
  const angewandt = await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
  ok(angewandt.length === 1 && gruppeInDerGruppe(G2c) && aufnahme.heldGroupInvitation(G2c) === null,
    "2t a held invitation from her guardian becomes the group at the next drain — no waiting for his second yes");

  // Counter-probe: the same held invitation from somebody else stays held.
  alsMia();
  addGuardianAnchor(PAPA.deviceId);
  const G2d = await evasGruppe();
  aufnahme.holdGroupInvitation({
    groupId: G2d, name: "Familie", members: mitglieder,
    founderProof: (await baueEinladung(G2d, mitglieder)).groupMeta.founderProof,
    senderDeviceId: EVA, fromInvitation: true, heldAt: Date.now(), guardianAsked: true,
  });
  await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
  ok(!gruppeInDerGruppe(G2d) && aufnahme.heldGroupInvitation(G2d) !== null, "2u held from somebody else: still waits for the guardian");

  // 3347q: a held invitation from Papa whose proof no longer holds (here: the
  // founder proof of ANOTHER group) brings no group — and leaves no yes
  // behind: the drain stored it before the proof was checked again.
  alsMia();
  addGuardianAnchor(PAPA.deviceId);
  const G2v = await evasGruppe();
  const fremd = await evasGruppe();
  aufnahme.holdGroupInvitation({
    groupId: G2v, name: "Familie", members: mitglieder,
    founderProof: (await baueEinladung(fremd, mitglieder)).groupMeta.founderProof,
    senderDeviceId: PAPA.deviceId, fromInvitation: true, heldAt: Date.now(), guardianAsked: true,
  });
  await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
  ok(!gruppeInDerGruppe(G2v), "2v [core] Papa's held invitation with a proof that no longer holds: no group");
  ok(!aufnahme.isGroupAdmittedByGuardian(G2v), "2v [core] …and no yes stays behind for that group (3347q)");
  aufnahme.holdGroupInvitation({
    groupId: G2v, name: "Familie", members: mitglieder,
    founderProof: (await baueEinladung(G2v, mitglieder)).groupMeta.founderProof,
    senderDeviceId: EVA, fromInvitation: true, heldAt: Date.now(), guardianAsked: true,
  });
  await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
  ok(!gruppeInDerGruppe(G2v) && aufnahme.heldGroupInvitation(G2v) !== null,
    "2w [core] so a later valid invitation to it from somebody else still waits for the guardian (3347q)");
}

// ── 3) The guardian's yes ──────────────────────────────────────────────────
/** Everything Mia's device holds after the invitation, to replay the yes on. */
async function miaMitGehaltenerEinladung({ confirmed = true } = {}) {
  store.clear();
  const g = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify({
    ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: confirmed,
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
async function jaVon(signer, childId, groupId, liste = mitglieder) {
  const zurueck = new Map(store);
  store.clear();
  store.set("aregoland_identity", JSON.stringify(signer));
  // 2950e: the guardian is shown the roster without the child — his yes is bound to it.
  const gezeigt = liste.filter((m) => m.deviceId !== childId);
  const held = await approveGroupJoinForChild({
    identity: signer, childId, groupId, groupName: "Familie", members: gezeigt, memberCount: gezeigt.length,
  });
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
  const { g } = await miaMitGehaltenerEinladung();
  const id = JSON.parse(store.get("aregoland_identity"));
  delete id.guardian_confirmed;
  store.set("aregoland_identity", JSON.stringify(id));
  const ja = await jaVon(PAPA, MIA.deviceId, g);
  await kindHandler().handleChildGroupJoinApproved(ja.message);
  ok(!gruppeInDerGruppe(g), "3i2 the confirmation ABSENT on this device: his yes does not count either (S10)");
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

// 3329: the yes given on the guardian's SECOND device (Aras' PC; first seen as
// 2170 „I confirm on the Windows app and nothing happens"). The child anchored
// the device that linked it; the PC got the request through the relay like
// every guardian device and signed with its own key. Until 3329 the child asked
// `getVerwalter().includes(parent_id)` alone, dropped the yes as
// `not_my_guardian`, never acknowledged it — „Antwort in Zustellung" for good.
// Now a device PROVEN to be of the anchored guardian's account carries it (a
// real attested roster, received the real way); an unproven one still does not.
{
  const { attestedAccount } = await import("./harness/attested-roster.mjs");
  const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
  const { addGuardianAnchor } = await import("../src/app/lib/guardian-anchors.ts");
  const papaKonto = await attestedAccount(); // clears the store — before Mia's world
  const PAPA_HANDY = { ...papaKonto.main, displayName: "Papa", keyType: "jwk" };
  const PAPA_PC = { ...papaKonto.second, displayName: "Papa", keyType: "jwk" };
  const miaMitPapasHandy = async ({ roster }) => {
    store.clear();
    const g = await evasGruppe();
    store.set("aregoland_identity", JSON.stringify({
      ...MIA, is_child: true, guardians: [PAPA_HANDY.deviceId], guardian_confirmed: true,
    }));
    FSK(6);
    buehne(addGuardianAnchor(PAPA_HANDY.deviceId), "3k the linking device is anchored on Mia's device");
    if (roster) buehne(await handleIncomingDeviceRoster(PAPA_HANDY.deviceId, papaKonto.msg), "3k Papa's attested roster arrives");
    aufnahme.holdGroupInvitation({
      groupId: g, name: "Familie", members: mitglieder,
      founderProof: (await baueEinladung(g, mitglieder)).groupMeta.founderProof,
      senderDeviceId: EVA, fromInvitation: true, heldAt: Date.now(),
    });
    return g;
  };
  {
    const g = await miaMitPapasHandy({ roster: true });
    const ja = await jaVon(PAPA_PC, MIA.deviceId, g);
    buehne(ja.held && ja.message?.parent_id === PAPA_PC.deviceId, "3k the PC holds its own signed yes");
    await kindHandler().handleChildGroupJoinApproved(ja.message);
    ok(gruppenModul.loadGroupMeta(g)?.name === "Familie" && aufnahme.heldGroupInvitation(g) === null,
      "3k the yes from the guardian's PROVEN second device takes Mia in (3329)");
  }
  {
    const g = await miaMitPapasHandy({ roster: false });
    const ja = await jaVon(PAPA_PC, MIA.deviceId, g);
    await kindHandler().handleChildGroupJoinApproved(ja.message);
    ok(!gruppeInDerGruppe(g) && aufnahme.heldGroupInvitation(g) !== null,
      "3l the same yes while nothing PROVES the PC is Papa's: outside, still held");
  }
  {
    const g = await miaMitPapasHandy({ roster: true });
    const ja = await jaVon(FREMD, MIA.deviceId, g);
    await kindHandler().handleChildGroupJoinApproved(ja.message);
    ok(!gruppeInDerGruppe(g), "3m beside a proven roster, a stranger's signed yes still does not count");
  }
  {
    // 3329ar: the invitation itself from Papa's PROVEN second device is his yes.
    store.clear();
    const g = await evasGruppe();
    store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA_HANDY.deviceId], guardian_confirmed: true }));
    FSK(6);
    buehne(addGuardianAnchor(PAPA_HANDY.deviceId), "3n the linking device is anchored");
    buehne(await handleIncomingDeviceRoster(PAPA_HANDY.deviceId, papaKonto.msg), "3n Papa's attested roster arrives");
    const einladung = { ...(await baueEinladung(g, [...mitglieder, { deviceId: PAPA_PC.deviceId, displayName: "Papa", role: "member" }])), senderDeviceId: PAPA_PC.deviceId, senderName: "Papa" };
    await empfange(`${MIA.deviceId}:${PAPA_PC.deviceId}`, einladung);
    ok(gruppeInDerGruppe(g) && aufnahme.heldGroupInvitation(g) === null, "3n invited from Papa's PROVEN second device: the group is there at once (3329ar)");
  }
}

// 2950e: the yes covers the roster it was asked about, and ends with the membership.
{
  const { g } = await miaMitGehaltenerEinladung();
  // The guardian said yes to a list with a stranger in it — the child holds the real one.
  const ja = await jaVon(PAPA, MIA.deviceId, g, [...mitglieder, { deviceId: "FREMDER-X", displayName: "X", role: "member" }]);
  await kindHandler().handleChildGroupJoinApproved(ja.message);
  ok(!gruppeInDerGruppe(g) && !aufnahme.isGroupAdmittedByGuardian(g),
    "3k a yes over ANOTHER roster takes nothing in (2950e, roster digest)");
  const ohne = { ...ja.message };
  delete ohne.roster_digest;
  await kindHandler().handleChildGroupJoinApproved(ohne);
  ok(!aufnahme.isGroupAdmittedByGuardian(g), "3l a yes without a roster digest takes nothing in");
}
{
  const { g } = await miaMitGehaltenerEinladung();
  const ja = await jaVon(PAPA, MIA.deviceId, g);
  await kindHandler().handleChildGroupJoinApproved(ja.message);
  ok(aufnahme.isGroupAdmittedByGuardian(g), "3m stage: the yes is held after joining");
  const { removeGroupForMe } = await import("../src/app/lib/group-teardown.ts");
  removeGroupForMe(g);
  ok(!aufnahme.isGroupAdmittedByGuardian(g) && !aufnahme.mayJoinGroup(g),
    "3n after leaving, the yes is gone — a later invitation asks the guardian again (2950e)");
}

// ── 4) The first group message ─────────────────────────────────────────────
// 2373: this section read the bootstrap question from the source as a regex —
// `const mayJoinGroup = () => true;` in front of it, or the line commented out,
// kept the wording and the gate green while a child under 12 was bootstrapped
// into a group without the guardian's yes (1352h). Now the message handler is
// CUT out of the hook and DRIVEN, with the real modules it imports itself
// (`importsFor`); what it does not need for this question is a recording stub.
// Measured is what the handler does: before the yes it stops with the
// guardian's reason and never reaches the mirror; after the yes it goes on.
{
  const R = await import("./harness/source-reader.mjs");
  const HOOK = "src/app/hooks/use-p2p-handlers.ts";
  const zweig = R.cut(HOOK, { callArg: "manager.onGroupMessage" });
  ok(!!zweig.node, "4a stage: the message handler is cut out of the hook");
  const echt = await R.importsFor(HOOK, [
    "loadIdentity", "ownIdentityForRoom", "notYetFiled", "neverFiled", "groupRemovedByMe", "getPeerIdFromRoomId", "loadGroupMembers",
    "isSenderAccountProven", "admitIfInvitedByGuardian", "admitIfGroupMessageFromInvitingGuardian", "isGroupMessageSenderAuthorized", "heldGroupInvitation",
    "evaluateGroupFounderBinding", "parkGroupInvitation", "NO_NAME", "GROUP_WAITS_FOR_GUARDIAN_WHY",
    "GROUP_SENDER_NOT_LINE_WHY", "GROUP_SENDER_NOT_MEMBER_WHY", "GROUP_SENDER_NOT_BROUGHT_WHY", "NO_IDENTITY_WHY",
  ]);
  const log = [];
  const lauf = zweig.node ? R.drive(zweig.text, echt, { log, name: HOOK }) : null;
  const ersteNachricht = async (g) => ({
    groupId: g, senderDeviceId: EVA, senderName: "Eva", members: mitglieder,
    groupMeta: { name: "Familie", founderProof: (await baueEinladung(g, mitglieder)).groupMeta.founderProof },
    text: "Hallo", ts: new Date().toISOString(),
  });
  const fahre = async (g) => {
    const nachricht = await ersteNachricht(g);
    log.length = 0;
    const antwort = await lauf.value(raum, nachricht);
    await R.settle();
    const i = log.findIndex((e) => e.name === "loadGroupMeta");
    return { antwort, weiter: i >= 0 };
  };
  if (lauf) {
    alsMia();
    const g = await evasGruppe();
    store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
    FSK(6);
    const vorher = await fahre(g);
    ok(JSON.stringify(vorher.antwort) === JSON.stringify(echt.notYetFiled(echt.GROUP_WAITS_FOR_GUARDIAN_WHY)),
      "4b BEFORE the yes the first message stops with the guardian's reason (`admitIfInvitedByGuardian`, the same question as the invitation)");
    ok(!vorher.weiter, "4c …and never reaches the group mirror");
    ok(aufnahme.heldGroupInvitation(g)?.fromInvitation === false, "4c' …and the group is held, not dropped");
    aufnahme.markGroupAdmittedByGuardian(g);
    const nachher = await fahre(g);
    ok(nachher.weiter, "4c'' counter-probe: with the yes the same message goes on into the mirror — the drive reaches past the gate");

    // 3005x: the guardian WRITING in a group is not his yes to somebody else's
    // invitation. Eva owns the group, Papa is an ordinary member there, Eva's
    // invitation of Mia is held — Papa writes, nothing is admitted. Only when
    // Papa is the one who invited (inviter of the held invitation, or owner of
    // the roster his message brings) does his message count (3329ar).
    const { addGuardianAnchor } = await import("../src/app/lib/guardian-anchors.ts");
    const papaRaum = `${MIA.deviceId}:${PAPA.deviceId}`;
    const papaZeile = { deviceId: PAPA.deviceId, displayName: "Papa" };
    const vonPapa = async (g, rolle) => {
      const liste = rolle === "owner"
        ? [{ ...papaZeile, role: "owner" }, ...mitglieder.map((m) => ({ ...m, role: "member" }))]
        : [...mitglieder, { ...papaZeile, role: "member" }];
      return { ...(await ersteNachricht(g)), senderDeviceId: PAPA.deviceId, senderName: "Papa", members: liste };
    };
    const papaSchreibt = async (g, rolle) => { await lauf.value(papaRaum, await vonPapa(g, rolle)); await R.settle(); };
    const alsMiaMitPapa = () => { alsMia(); buehne(addGuardianAnchor(PAPA.deviceId), "stage: Papa is anchored on Mia's device"); };

    alsMiaMitPapa();
    const gx = await evasGruppe();
    await fahre(gx);
    buehne(aufnahme.heldGroupInvitation(gx)?.senderDeviceId === EVA, "stage: Eva's invitation of Mia is held");
    await papaSchreibt(gx, "member");
    ok(!aufnahme.isGroupAdmittedByGuardian(gx) && !aufnahme.mayJoinGroup(gx),
      "4f [core] Papa writes as an ordinary member of Eva's group: no admission (3005x)");
    ok(aufnahme.heldGroupInvitation(gx)?.senderDeviceId === EVA, "4f' …Eva's invitation stays held");

    alsMiaMitPapa();
    const gy = await evasGruppe();
    await papaSchreibt(gy, "member");
    ok(!aufnahme.isGroupAdmittedByGuardian(gy), "4g [core] nothing held, Papa a member of the brought roster: no admission");

    alsMiaMitPapa();
    const gz = await evasGruppe();
    await papaSchreibt(gz, "owner");
    ok(aufnahme.isGroupAdmittedByGuardian(gz), "4h [core] Papa owns the roster his message brings: his message is his yes (3329ar)");

    alsMiaMitPapa();
    const gw = await evasGruppe();
    aufnahme.holdGroupInvitation({
      groupId: gw, name: "Familie", members: mitglieder,
      founderProof: (await baueEinladung(gw, mitglieder)).groupMeta.founderProof,
      senderDeviceId: PAPA.deviceId, fromInvitation: true, heldAt: Date.now(), guardianAsked: true,
    });
    await papaSchreibt(gw, "member");
    ok(aufnahme.isGroupAdmittedByGuardian(gw), "4i [core] Papa is the inviter of the held invitation: his message is his yes");
  }
}
// And the lever the bootstrap question feeds, driven: an empty authority is refused
// without the yes and accepted with it.
{
  const { isGroupMessageSenderAuthorized } = await import("../src/app/lib/group-message-guard.ts");
  alsMia();
  const g = await evasGruppe();
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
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
  store.set("aregoland_identity", JSON.stringify({ ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true }));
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

// ── 7) Creating a group — the same question (1730o) ────────────────────────
//
// Under 12 with a guardian nothing exists before the yes: no group in any
// store, no chat card, no announcement queued. The yes is bound to the name
// and exactly these members; the child device creates only that, and only once.
{
  const { requestGroupCreation, withdrawGroupCreation, GROUP_CREATED_BY_APPROVAL_EVENT } =
    await import("../src/app/lib/group-create-request.ts");
  const { approveGroupCreateForChild } = await import("../src/app/lib/group-join-approval.ts");
  const { relayObjectGone } = await import("../src/app/lib/guardian-relay-outbox.ts");
  const events = [];
  globalThis.dispatchEvent = (e) => { events.push(e?.type); return true; };

  const LEA = { deviceId: "LEA-HANDY", displayName: "Lea" };
  const TOM = { deviceId: "TOM-HANDY", displayName: "Tom" };
  /** Nothing that looks like a group anywhere on this device. */
  const nichtsVonEinerGruppe = () =>
    [...store.keys()].every((k) => !k.startsWith("aregoland_group_event_pending_"))
    && Object.keys(JSON.parse(store.get("aregoland_group_meta") ?? "{}")).length === 0
    && Object.keys(JSON.parse(store.get("aregoland_group_members") ?? "{}")).length === 0
    && chatModul.loadPersistedChats().every((c) => !c.isGroup);

  /** The yes as the guardian device sends it, for the list IT was shown. */
  async function jaZumAnlegen(signer, childId, requestId, name, memberIds) {
    const zurueck = new Map(store);
    store.clear();
    store.set("aregoland_identity", JSON.stringify(signer));
    const held = await approveGroupCreateForChild({ identity: signer, childId, requestId, groupName: name, memberIds });
    const item = loadGuardianDeliveries().find((i) => i.message?.type === "child_group_create_approved");
    store.clear();
    for (const [k, v] of zurueck) store.set(k, v);
    return { held, message: item?.message };
  }
  function miaWillAnlegen({ confirmed = true } = {}) {
    alsMia({ confirmed });
    const r = requestGroupCreation({ name: "Fußball", members: [LEA, TOM] });
    return r;
  }

  {
    const r = miaWillAnlegen();
    ok(r.kind === "held", "7a child under 12 with guardian: the wish is held");
    ok(nichtsVonEinerGruppe(), "7b BEFORE the yes: no group store entry, no chat card, nothing queued to anybody");
    const bitte = loadGuardianRelays().find((i) => i.payload?.t === "group_create_request");
    ok(bitte?.payload?.request_id === r.creation.requestId
      && bitte.payload.members.length === 2 && bitte.payload.group_name === "Fußball",
      "7c the guardian is asked, with the name and EVERY member");
    ok(relayObjectGone(bitte.payload) === false, "7d the request stays while the wish stands");

    const ja = await jaZumAnlegen(PAPA, MIA.deviceId, r.creation.requestId, "Fußball", [LEA.deviceId, TOM.deviceId]);
    ok(ja.held && ja.message, "7e the guardian device holds its signed yes");
    await kindHandler().handleChildGroupCreateApproved(ja.message);
    const gruppen = Object.values(JSON.parse(store.get("aregoland_group_meta") ?? "{}"));
    ok(gruppen.length === 1 && gruppen[0].name === "Fußball", "7f AFTER the yes: exactly this group exists");
    const g = gruppen[0]?.id;
    const mitglieder7 = gruppenModul.loadGroupMembers(g);
    ok(mitglieder7.some((m) => m.deviceId === MIA.deviceId && m.role === "owner")
      && mitglieder7.some((m) => m.deviceId === LEA.deviceId) && mitglieder7.some((m) => m.deviceId === TOM.deviceId),
      "7g …with the child as founder and exactly the chosen members");
    ok(chatModul.loadPersistedChats().some((c) => c.id === g), "7h …in the chat list");
    ok(aufnahme.isGroupAdmittedByGuardian(g), "7h2 …and the yes it was created on travels with it to the child's other devices");
    ok(events.includes(GROUP_CREATED_BY_APPROVAL_EVENT), "7i …and the app is asked to invite the members");
    ok(aufnahme.heldGroupCreation(r.creation.requestId) === null && relayObjectGone(bitte.payload) === true,
      "7j the wish is used up, the request to the guardian goes with it");
    await kindHandler().handleChildGroupCreateApproved(ja.message);
    ok(Object.keys(JSON.parse(store.get("aregoland_group_meta") ?? "{}")).length === 1,
      "7k the same yes delivered again creates no second group");
  }
  {
    const r = miaWillAnlegen();
    const ja = await jaZumAnlegen(PAPA, MIA.deviceId, r.creation.requestId, "Fußball", [LEA.deviceId]);
    await kindHandler().handleChildGroupCreateApproved(ja.message);
    ok(nichtsVonEinerGruppe() && aufnahme.heldGroupCreation(r.creation.requestId) !== null,
      "7l the guardian was shown ANOTHER list: nothing is created, the wish stays");
  }
  {
    const r = miaWillAnlegen();
    const ja = await jaZumAnlegen(PAPA, MIA.deviceId, r.creation.requestId, "Party", [LEA.deviceId, TOM.deviceId]);
    await kindHandler().handleChildGroupCreateApproved(ja.message);
    ok(nichtsVonEinerGruppe(), "7m …another name: nothing is created");
  }
  {
    const r = miaWillAnlegen();
    const ja = await jaZumAnlegen(FREMD, MIA.deviceId, r.creation.requestId, "Fußball", [LEA.deviceId, TOM.deviceId]);
    await kindHandler().handleChildGroupCreateApproved(ja.message);
    ok(nichtsVonEinerGruppe(), "7n a validly signed yes by someone not anchored as guardian: nothing");
  }
  {
    // The case in which the signature is the ONLY bolt: everything else is
    // right — the anchored guardian named, his real key along, the digest of
    // exactly this wish — but the signature is by someone else.
    const r = miaWillAnlegen();
    const echt = await jaZumAnlegen(PAPA, MIA.deviceId, r.creation.requestId, "Fußball", [LEA.deviceId, TOM.deviceId]);
    const fremd = await jaZumAnlegen(FREMD, MIA.deviceId, r.creation.requestId, "Fußball", [LEA.deviceId, TOM.deviceId]);
    await kindHandler().handleChildGroupCreateApproved({ ...echt.message, signature: fremd.message.signature, timestamp: fremd.message.timestamp });
    ok(nichtsVonEinerGruppe(), "7v the guardian named, his key along, the right list — but another signature: nothing");
  }
  {
    const r = miaWillAnlegen({ confirmed: false });
    const ja = await jaZumAnlegen(PAPA, MIA.deviceId, r.creation.requestId, "Fußball", [LEA.deviceId, TOM.deviceId]);
    await kindHandler().handleChildGroupCreateApproved(ja.message);
    ok(nichtsVonEinerGruppe(), "7o the anchored guardian is not confirmed: his yes creates nothing");
  }
  {
    const r = miaWillAnlegen();
    const ja = await jaZumAnlegen(PAPA, MIA.deviceId, r.creation.requestId, "Fußball", [LEA.deviceId, TOM.deviceId]);
    ok(withdrawGroupCreation(r.creation.requestId), "7p stage: the child takes the wish back");
    await kindHandler().handleChildGroupCreateApproved(ja.message);
    ok(nichtsVonEinerGruppe(), "7q a yes after withdrawing creates nothing");
  }
  {
    alsMia();
    const viele = Array.from({ length: 31 }, (_, i) => ({ deviceId: `K${i}-HANDY`, displayName: `K${i}` }));
    const r = requestGroupCreation({ name: "Klasse", members: viele });
    ok(r.kind === "too_many" && aufnahme.loadHeldGroupCreations().length === 0
      && !loadGuardianRelays().some((i) => i.payload?.t === "group_create_request"),
      "7r more members than a wish can show whole: nothing held, nobody asked");
  }
  // The two entry points ask this question — read from the source, like 4).
  {
    const kreis = readFileSync(new URL("../src/app/components/KreisScreen.tsx", import.meta.url), "utf8");
    const blatt = readFileSync(new URL("../src/app/components/NewGroupModal.tsx", import.meta.url), "utf8");
    ok(/const canCreateGroup = identity !== null && snapshot\.groupAdmission !== "none";/.test(kreis)
      && /groupAdmission: groupAdmission\(\)/.test(kreis),
      "7s the Kreis offers creating by the same question, not by a level");
    const iFrage = blatt.indexOf('if (nowAdmission === "guardian") {');
    const iSelbst = blatt.indexOf('if (nowAdmission !== "self")');
    const iAnlegen = blatt.indexOf("await createGroupWithCard(");
    const selbstZweig = blatt.slice(iSelbst, iAnlegen);
    ok(/setRequestError\(t\("kreis\.newGroup\.nobodyCanAnswer"\)\)/.test(selbstZweig),
      "7t2 when the question turned to no while the sheet was open, the reason stands under the button (P14)");
    ok(iFrage > 0 && iSelbst > iFrage && iAnlegen > iSelbst,
      "7t the sheet asks before it creates: guardian → wish, anything but self → nothing");
    ok(!/contact:group-create/.test(readFileSync(new URL("../src/app/lib/fsk-catalog.ts", import.meta.url), "utf8")),
      "7u no level of its own left for creating");
  }
}

// ── 8) The FOURTH way: the account's own devices (1730t) ─────────────────────
//
// `applyIncomingGroup` (device sync) asks `mayJoinGroup` like the other three.
// Refused means „not yet": the guardian's yes travels itself (pot
// `group_admission`), registered BEFORE the group pot, so in one sync answer it
// is in place when the group arrives. Driven through the real engine entry
// (`applySyncState`), not through the store function.
{
  const { applySyncState, buildFullState } = await import("../src/app/lib/sync-engine.ts");
  gruppenModul.initGroupSync();
  const datensatz = (id, name = "Familie") => ({
    id, name, createdAt: "2026-09-01T00:00:00.000Z", updatedAt: new Date().toISOString(),
    members: [{ deviceId: EVA, displayName: "Eva", role: "owner" }, { deviceId: MIA.deviceId, displayName: "Mia", role: "member" }],
  });

  {
    alsMia();
    const g = await evasGruppe();
    await applySyncState({ pots: { group: [datensatz(g)] } }, "sibling");
    ok(!gruppeInDerGruppe(g), "8a a sibling brings a group this device may not take in: nothing written");
  }
  {
    alsMia({ level: 12 });
    const g = await evasGruppe();
    await applySyncState({ pots: { group: [datensatz(g)] } }, "sibling");
    ok(gruppeInDerGruppe(g), "8b counter-probe: a device that decides itself takes the same record");
  }
  {
    alsMia();
    const g = await evasGruppe();
    await applySyncState({
      pots: { group_admission: [{ id: g, updatedAt: new Date().toISOString() }], group: [datensatz(g)] },
    }, "sibling");
    ok(gruppeInDerGruppe(g), "8c the guardian's yes travels with it: the approved group arrives in the same answer");
    ok(aufnahme.isGroupAdmittedByGuardian(g), "8d …and the yes is stored here too");
  }
  {
    alsMia();
    const g = await evasGruppe();
    aufnahme.markGroupAdmittedByGuardian(g);
    const stand = buildFullState();
    ok((stand.pots?.group_admission ?? []).some((r) => r.id === g),
      "8e a yes stored on this device is in what it offers its siblings");
  }
  {
    alsMia();
    const g = await evasGruppe();
    store.set("aregoland_group_guardian_admitted", JSON.stringify([g]));
    ok(aufnahme.isGroupAdmittedByGuardian(g) && aufnahme.mayJoinGroup(g),
      "8f a yes stored before it travelled (plain identifier) still counts");
  }
  {
    alsMia();
    const g = await evasGruppe();
    gruppenModul.saveGroupMeta({ id: g, name: "Familie", createdAt: "2026-01-01T00:00:00.000Z" });
    const spaeter = { ...datensatz(g, "Familie neu"), updatedAt: new Date(Date.now() + 60_000).toISOString() };
    await applySyncState({ pots: { group: [spaeter] } }, "sibling");
    ok(gruppenModul.loadGroupMeta(g)?.name === "Familie neu",
      "8g a group already on this device runs on: the sibling's update is taken without asking");
  }
  {
    // 1730u × 1950: with the strict reading, „child device before its first
    // proven sign-in" is a real `none`. The invitation is parked and nobody is
    // asked — and the guardian IS asked the moment the confirmation arrives.
    const { setVerwalterConfirmed } = await import("../src/app/auth/identity.ts");
    alsMia();
    const id = JSON.parse(store.get("aregoland_identity"));
    delete id.guardian_confirmed;
    store.set("aregoland_identity", JSON.stringify(id));
    const g = await evasGruppe();
    const einladung = await baueEinladung(g, mitglieder);
    parkGroupInvitation({
      groupId: g, name: "Familie", members: mitglieder, founderProof: einladung.groupMeta.founderProof,
      senderDeviceId: EVA, fromInvitation: true, heldAt: Date.now(),
    }, { me: MIA.deviceId, inviterName: "Eva" });
    ok(aufnahme.heldGroupInvitation(g) !== null && !loadGuardianRelays().some((i) => i.payload?.t === "group_join_request"),
      "8j before the first proven sign-in: held, nobody asked");
    setVerwalterConfirmed(true);
    await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
    ok(loadGuardianRelays().some((i) => i.payload?.t === "group_join_request" && i.payload.group_id === g)
      && !gruppeInDerGruppe(g),
      "8k the confirmation arrives: now the guardian is asked — and the group still waits for his yes");
  }
  {
    const quelle = readFileSync(new URL("../src/app/lib/menschen-group-members.ts", import.meta.url), "utf8");
    const ab = quelle.indexOf("export function applyIncomingGroup");
    const zweig = quelle.slice(ab, quelle.indexOf("\n}\n", ab));
    // 3893a: the rule is the core's (`apply_incoming`), the deferral the web's.
    const kern = readFileSync(new URL("../core/src/cards/circle/groups.rs", import.meta.url), "utf8");
    const kab = kern.indexOf("fn apply_incoming(");
    const kzweig = kern.slice(kab, kern.indexOf("\n}\n", kab));
    ok(/mayJoin: mayJoinGroup\(id\)/.test(zweig) && /if \(r\.defer\) deferIncomingEntry\(\);/.test(zweig)
      && /if !known && !may_join \{\s*return Ok\(Applied::Defer\);/.test(kzweig),
      "8h refused means deferred, not dropped — the next sync brings the group again");
    const init = quelle.slice(quelle.indexOf("export function initGroupSync"));
    ok(init.indexOf("initGroupAdmissionSync()") > 0 && init.indexOf("initGroupAdmissionSync()") < init.indexOf("registerSyncPot<SyncedGroup>"),
      "8i the yes is registered before the group pot");
  }
}

console.log(`\ngroup-guardian-admission.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
