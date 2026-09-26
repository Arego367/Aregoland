// The ANSWER half of the „Verwalter-Brücke“ probe — does every silent exit of a
// guardian's yes name itself now, and does it keep its promise (2170, noticed at
// 1705, Card 11.45).
//
// WHY THIS RUN EXISTS. Aras: „I confirm the two group invitations on the Windows
// app and nothing happens.“ 2025 had closed the REQUEST direction of the bridge
// (`guardian-bridge-diag.smoke.mjs`, Support #128). The ANSWER direction stayed
// dark, and it is exactly the half of the sentence above. Measured at the code:
// `handleChildGroupJoinApproved` had ELEVEN ways out and every one of them was a
// `console.warn` or nothing at all — and the production build DROPS `console.*`
// from the app source (`vite.config.ts`, `esbuild.drop` on `command === 'build'`).
// So on the device a person actually holds, a guardian's yes that stopped left
// no trace anywhere. Neither the person nor a diagnosis could say which bolt it
// was.
//
// WHAT IS HELD DOWN HERE:
//   • the GUARDIAN side writes what his yes did — held (and honestly WHERE),
//     handed over, resent, acknowledged, refused, given up;
//   • the CHILD side names every one of its exits, each with its own word;
//   • the count of devices stands beside it, because „did it go to the device my
//     child uses“ is the question the guardian cannot otherwise ask;
//   • and NOTHING else does: no display name, no group name, no device
//     identifier ever reaches the text (**R2**, **S2**). The secrets below travel
//     through the REAL package on purpose — searching for them in the output is
//     the only way to prove they did not come out the other end.
//
// A MUTANT PER EXIT. A green probe run is worth nothing on its own: a line can
// be green because something else wrote it, or because the rig never reached the
// bolt at all. So every exit below is driven AND silenced again — the one
// `logGuardianAnswerIn`/`Out` call for it is cut out of a copy of the source, the
// same drive is repeated, and the run must go RED. An exit whose mutant stays
// green was never measured. The counter-measurement runs as a second pass
// (`--mutants`), because cutting a line means reloading the module graph.
//
// Runs as:  npx tsx tests/guardian-answer-diag.smoke.mjs
//           npx tsx tests/guardian-answer-diag.smoke.mjs --mutants

import { readFileSync, writeFileSync, copyFileSync, existsSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HIER = dirname(fileURLToPath(import.meta.url));
const WURZEL = join(HIER, "..");
const KIND_DATEI = join(WURZEL, "src/app/hooks/use-child-actions.ts");
const OUTBOX_DATEI = join(WURZEL, "src/app/lib/guardian-delivery-outbox.ts");

// ── Stage ───────────────────────────────────────────────────────────────────
const store = new Map();
let verweigert = null; // a key the store REFUSES — without it no run can measure
                       // what the probe writes on a full device, and that is one
                       // of the places it used to say the opposite (1885k).
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (verweigert && String(k).includes(verweigert)) {
      const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e;
    }
    store.set(k, String(v));
  },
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
// No socket is opened in this run: the relay is best-effort and would only add
// noise. What the outbox HANDS OVER is measured, not what a server does with it.
globalThis.WebSocket = class { constructor() { this.readyState = 0; } close() {} send() {} };
globalThis.WebSocket.OPEN = 1;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const diag = await import("../src/app/lib/diagnostics.ts");
const outbox = await import("../src/app/lib/guardian-delivery-outbox.ts");
const freigabe = await import("../src/app/lib/group-join-approval.ts");
const zulassung = await import("../src/app/lib/group-guardian-admission.ts");
const grabsteine = await import("../src/app/lib/device-sync-tombstones.ts");
const entfernung = await import("../src/app/lib/group-removal.ts");
const gruppenSpeicher = await import("../src/app/lib/menschen-group-members.ts");
const { resetLocalWriteState } = await import("../src/app/lib/local-store.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");

async function echtesGeraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const MIA = await echtesGeraet("Mia");
const PAPA = await echtesGeraet("Papa");
const EVA = await echtesGeraet("Eva");

// THE SECRETS. They travel through the REAL package — only that way does the
// search below prove they really do not come out the other end. A made-up text
// that was never fed in is absent by itself.
const GEHEIM_GRUPPE = "Skatclub Rosenheim";
const GEHEIM_NAME = "Eva Mustermann";
const GRUPPE = "group-" + "b".repeat(50);

function alsVerwalter() {
  store.clear();
  // The catch-up shelf lives in the MODULE, not in the store — `store.clear()`
  // leaves it standing, and the next stage would read a value the round before
  // shelved. That is not a stage detail: it made „lies nowhere" measure the
  // round before it (the reset trap, one floor down).
  resetLocalWriteState();
  store.set("aregoland_identity", JSON.stringify({ ...PAPA }));
  store.set("aregoland_linked_children", JSON.stringify([{ childId: MIA.deviceId, displayName: "Mia", fskLevel: 6 }]));
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
  diag.setProbeEnabled("guardian", true);
  diag.clearProbe("guardian");
}

/** The child as it really stands: under 12, Papa anchored AND confirmed (1346). */
function alsMia(opts = {}) {
  store.clear();
  resetLocalWriteState(); // siehe alsVerwalter

  store.set("aregoland_identity", JSON.stringify({
    ...MIA, is_child: true,
    guardians: opts.ohneVerwalter ? [] : [PAPA.deviceId],
    guardian_confirmed: opts.unbestaetigt ? false : true,
  }));
  saveFsk({ level: opts.fsk ?? 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  diag.setProbeEnabled("guardian", true);
  diag.clearProbe("guardian");
}

/** A group invitation lying on this device and waiting for the guardian's yes. */
function einladungHalten(extra = {}) {
  return zulassung.holdGroupInvitation({
    groupId: GRUPPE, name: GEHEIM_GRUPPE, avatar: "",
    members: [{ deviceId: EVA.deviceId, displayName: GEHEIM_NAME }, { deviceId: MIA.deviceId, displayName: "Mia" }],
    senderDeviceId: EVA.deviceId, founderProof: null, fromInvitation: true, heldAt: Date.now(),
    ...extra,
  });
}

const text = () => diag.getProbeText("guardian", "Verwalter-Bruecke");
const handlerFuer = (identity) => createChildActionHandlers({
  identity, manager: { ensureFreshConnection() {} },
  updateContactStatus() {}, setContactsVersion() {}, setChatListVersion() {},
});

// ════════════════════════════════════════════════════════════════════════════
// 1) GUARDIAN SIDE — the yes leaves and is held
// ════════════════════════════════════════════════════════════════════════════
alsVerwalter();
buehne(await freigabe.approveGroupJoinForChild({
  identity: loadIdentity(), childId: MIA.deviceId, groupId: GRUPPE, groupName: GEHEIM_GRUPPE,
}), "the guardian could sign and hold his yes");
const verwalterText1 = text();
ok(/guardian→child child_group_join_approved/.test(verwalterText1), "1a the guardian side names the kind AND the direction");
ok(/queued/.test(verwalterText1), "1b and says the yes is held");
ok(/devices=1/.test(verwalterText1), "1c with the COUNT of child devices it is held for — the guardian's own question");
ok(/handed_to_relay/.test(verwalterText1), "1d and that it was handed to the relay");

// THE SIGNED PACKAGE — taken out of the real outbox, not rebuilt.
const gehalten = outbox.loadGuardianDeliveries();
buehne(gehalten.length === 1, "exactly one delivery is held");
const JA = gehalten[0].message;
const SCHLUESSEL = gehalten[0].key;
buehne(JA.type === "child_group_join_approved" && JA.signature, "the held package is the signed yes");

// ── 1e) the full storage: the honest word, not its opposite (1885k) ─────────
alsVerwalter();
verweigert = "aregoland_pending_guardian_deliveries";
outbox.enqueueGuardianDelivery(MIA.deviceId, SCHLUESSEL, JA);
verweigert = null;
ok(outbox.loadGuardianDeliveries().some((i) => i.key === SCHLUESSEL),
   "1e anchor: the store refused, the shelf caught it — the yes really IS waiting");
ok(/queued_on_shelf/.test(text()), "1f and the probe says exactly that");
ok(!/refused_not_stored/.test(text()), "1g and NOT „lies nowhere“ — that was the statement that said the opposite");

// ── 1h) lies nowhere: the store refuses AND the shelf is too small ──────────
alsVerwalter();
verweigert = "aregoland_pending_guardian_deliveries";
outbox.enqueueGuardianDelivery(MIA.deviceId, SCHLUESSEL, { ...JA, fuell: "x".repeat(600 * 1024) });
verweigert = null;
ok(!outbox.loadGuardianDeliveries().some((i) => i.key === SCHLUESSEL),
   "1h anchor: neither store nor shelf took it — the yes lies nowhere");
ok(/refused_not_stored/.test(text()), "1i and only THERE does the probe say so");

// ── 1j) given up: the link is dissolved and everything waiting falls away ───
alsVerwalter();
outbox.enqueueGuardianDelivery(MIA.deviceId, SCHLUESSEL, JA);
diag.clearProbe("guardian");
outbox.clearGuardianDeliveriesForChild(MIA.deviceId);
ok(/given_up/.test(text()), "1j the quietest loss on the bridge says its name");

// ── 1k) resent: the backoff driver comes round again ────────────────────────
alsVerwalter();
outbox.enqueueGuardianDelivery(MIA.deviceId, SCHLUESSEL, JA);
diag.clearProbe("guardian");
await outbox.flushGuardianDeliveries(MIA.deviceId);
ok(/resent/.test(text()), "1k a repeat says it is a repeat, not a first send");

// ── 1s) superseded: the child reported a newer state, the yes is cleared ───
alsVerwalter();
outbox.enqueueGuardianDelivery(MIA.deviceId, SCHLUESSEL, JA);
diag.clearProbe("guardian");
ok(outbox.dropSupersededGuardianDelivery(MIA.deviceId, SCHLUESSEL, new Date(Date.parse(JA.timestamp) + 60000).toISOString()),
   "1s anchor: an overtaken yes really is cleared away");
ok(/superseded/.test(text()), "1t and it says so instead of just disappearing");

// ── 1u) stale: the guardian's OWN signature no longer verifies (836) ───────
//
// The package is broken in the one field the signature covers, so the
// self-check finds it outdated — the same state a format change would leave.
alsVerwalter();
outbox.enqueueGuardianDelivery(MIA.deviceId, "groupjoin:veraltet", { ...JA, group_id: GRUPPE + "x" });
diag.clearProbe("guardian");
await outbox.flushGuardianDeliveries(MIA.deviceId);
ok(!outbox.loadGuardianDeliveries().some((i) => i.key === "groupjoin:veraltet"), "1u anchor: the zombie really flew out");
ok(/stale_dropped/.test(text()), "1v and the end of that yes has a name");

// ── 1w) a stale SETTING is not finished, only wrongly signed (1855) ────────
alsVerwalter();
outbox.enqueueGuardianDelivery(MIA.deviceId, "setting:sprache", {
  type: "child_settings_update", parent_id: PAPA.deviceId, guardian_id: PAPA.deviceId,
  child_id: MIA.deviceId, kategorie: "sprache", payload_encrypted: "PWCv1:xxxx",
  parent_public_key_jwk: PAPA.publicKeyJwk, timestamp: new Date().toISOString(),
  signature: "AAAA" + String(JA.signature).slice(4),
});
diag.clearProbe("guardian");
await outbox.flushGuardianDeliveries(MIA.deviceId);
const einstText = text();
ok(/child_settings_update/.test(einstText), "1w the probe carries EVERY kind the outbox does, not only groups");
ok(/stale_resend_marked/.test(einstText), "1x a setting is marked for re-signing before it is cleared");

// ── 1y) the child profile goes its own way, and only there is „sent" true ──
alsVerwalter();
const PROFIL = { type: "child_profile_sync", child_id: MIA.deviceId, from: PAPA.deviceId, encrypted_profile: "PWCv1:yyyy", timestamp: new Date().toISOString() };
globalThis.__aregolandWs = null;
diag.clearProbe("guardian");
outbox.sendGuardianDelivery(MIA.deviceId, "childprofile:" + MIA.deviceId, PROFIL);
ok(/not_sent_no_link/.test(text()), "1y without an open connection of its own nothing goes out, and that stands there");
globalThis.__aregolandWs = { readyState: 1, send() {} };
diag.clearProbe("guardian");
outbox.sendGuardianDelivery(MIA.deviceId, "childprofile:" + MIA.deviceId, PROFIL);
ok(/sent_over_own_link/.test(text()), "1z and with one the probe says SENT — the only place this layer may");
ok(!/handed_to_relay/.test(text()), "1z2 and not „handed to the relay“ — that is the other way, and it knows less");
globalThis.__aregolandWs = null;

// ── 1l) the acknowledgement, and the three ways it is refused ──────────────
const AKTION = "guardian_delivery_ack";
const { signData } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
async function quittung(ts) {
  const zeit = ts ?? new Date(Date.now() + 5000).toISOString();
  return {
    type: "guardian_delivery_ack", child_id: MIA.deviceId, key: SCHLUESSEL,
    child_public_key_jwk: MIA.publicKeyJwk, timestamp: zeit,
    signature: await signData(getSigningKey(MIA), MIA.deviceId + AKTION + SCHLUESSEL + zeit),
  };
}
const ECHT = await quittung();

async function ackLauf(nachricht, { ohneGehaltene = false } = {}) {
  alsVerwalter();
  if (!ohneGehaltene) outbox.enqueueGuardianDelivery(MIA.deviceId, SCHLUESSEL, JA);
  diag.clearProbe("guardian");
  await outbox.handleGuardianDeliveryAck(nachricht);
  return text();
}
const ackText = await ackLauf(ECHT);
ok(/acked/.test(ackText), "1l the proof that the yes ARRIVED is written");
ok(/devices=1/.test(ackText), "1m with how many devices were still waiting when it answered");
ok(/ack_unsigned/.test(await ackLauf({ ...ECHT, signature: undefined })), "1n an unsigned receipt says so");
ok(/ack_foreign_key/.test(await ackLauf({ ...ECHT, child_public_key_jwk: EVA.publicKeyJwk })), "1o a foreign key under the child's id says so");
ok(/ack_bad_signature/.test(await ackLauf({ ...ECHT, signature: "AAAA" + String(ECHT.signature).slice(4) })), "1p a wrong signature says so");
ok(/ack_replay/.test(await ackLauf(await quittung(new Date(Date.now() - 600000).toISOString()))), "1q a replayed receipt says so");
ok(/ack_unknown/.test(await ackLauf(ECHT, { ohneGehaltene: true })), "1r a receipt for nothing held says so");

// ════════════════════════════════════════════════════════════════════════════
// 2) CHILD SIDE — every one of the eleven exits names itself
// ════════════════════════════════════════════════════════════════════════════
//
// Each drive starts from the WHOLE healthy stage and breaks exactly one thing.
// A rig that started from a broken stage would measure the outer layer, never
// the bolt it is aimed at.

async function kindLauf(bauen) {
  alsMia();
  einladungHalten();
  const { nachricht, identity } = await bauen();
  diag.clearProbe("guardian");
  await handlerFuer(identity === undefined ? loadIdentity() : identity).handleChildGroupJoinApproved(nachricht);
  return text();
}

const AUSGAENGE = [
  ["no_identity",            async () => ({ nachricht: JA, identity: null })],
  ["self_determined",        async () => { saveFsk({ level: 12, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" }); return { nachricht: JA }; }],
  ["no_subject",             async () => ({ nachricht: { ...JA, group_id: undefined } })],
  ["not_for_me",             async () => ({ nachricht: { ...JA, child_id: EVA.deviceId } })],
  ["unsigned",               async () => ({ nachricht: { ...JA, signature: undefined } })],
  ["not_my_guardian",        async () => { alsMia({ ohneVerwalter: true }); einladungHalten(); return { nachricht: JA }; }],
  ["guardian_not_confirmed", async () => { alsMia({ unbestaetigt: true }); einladungHalten(); return { nachricht: JA }; }],
  ["no_guardian_key",        async () => ({ nachricht: { ...JA, parent_public_key_jwk: undefined } })],
  ["bad_signature",          async () => ({ nachricht: { ...JA, signature: "AAAA" + String(JA.signature).slice(4) } })],
];

for (const [wort, bauen] of AUSGAENGE) {
  const t = await kindLauf(bauen);
  ok(/child←guardian child_group_join_approved/.test(t), `2·${wort} the child side writes at all`);
  ok(new RegExp(`\\b${wort}\\b`).test(t), `2·${wort} names ITS OWN exit, not a neighbour's`);
}

// ── replay: a SECOND, genuinely signed yes goes through, then the first one
// comes back in. Both are real packages out of the guardian's own outbox — a
// hand-edited timestamp would only ever reach `bad_signature`, because the
// stamp hangs in the signature.
alsVerwalter();
await new Promise((r) => setTimeout(r, 5));
buehne(await freigabe.approveGroupJoinForChild({
  identity: loadIdentity(), childId: MIA.deviceId, groupId: GRUPPE, groupName: GEHEIM_GRUPPE,
}), "the guardian could sign a second, later yes");
const JA_NEUER = outbox.loadGuardianDeliveries()[0].message;
buehne(Date.parse(JA_NEUER.timestamp) > Date.parse(JA.timestamp), "the second yes really is the later one");
alsMia();
einladungHalten();
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA_NEUER);
diag.clearProbe("guardian");
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
const replayText = text();
ok(/\breplay\b/.test(replayText), "2·replay an older yes played back in says so");
ok(!/\bbad_signature\b/.test(replayText), "2·replay and it got PAST the signature — otherwise this measured the wrong bolt");

// ── not_stored: the yes is genuine, the store does not take it ──────────────
alsMia();
einladungHalten();
diag.clearProbe("guardian");
verweigert = "aregoland_group_guardian_admitted";
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
verweigert = null;
ok(/\bnot_stored\b/.test(text()), "2·not_stored a yes that lies nowhere says so instead of nothing");

// ── no_held_invitation: the yes is stored, no invitation lies here ──────────
alsMia();
diag.clearProbe("guardian");
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
const ohneText = text();
ok(/\bno_held_invitation\b/.test(ohneText), "2·no_held_invitation the case that shows the person NOTHING says so");
ok(/\backed\b/.test(ohneText), "2·no_held_invitation is still acknowledged — and that stands there too");
// 2170p: decided at 2170c — this end stays SILENT on the screen. Without this
// line a row written here stayed green (mutant of the Tester).
ok(zulassung.loadDoneGroupInvitations().length === 0 && !store.has("aregoland_group_invitations_done"),
   "2·no_held_invitation writes no row — nothing lay here to turn into one");

// ── apply_null: the invitation is held and produces no group ───────────────
alsMia();
einladungHalten({ fromInvitation: false });
grabsteine.markTombstone(entfernung.GROUP_POT, GRUPPE, Date.now());
buehne(entfernung.groupRemovedByMe(GRUPPE), "the child really removed this group before");
diag.clearProbe("guardian");
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
ok(/\bapply_null\b/.test(text()), "2·apply_null the yes went through and NOTHING came of it — the likeliest shape of the report");

// ── 2170d: the row that says so (card 0.1.87) ─────────────────────────────
//
// Started in the state the finding names — held invitation, genuine signed
// yes, apply `null` — and the WHOLE end state asserted: the waiting row gone,
// the row that went through standing, its sentence read off the holdings, no
// name in it, the ack still out, nothing held.
{
  const erledigt = zulassung.loadDoneGroupInvitations();
  ok(erledigt.length === 1 && erledigt[0].groupId === GRUPPE, "2d·a the invitation that went through leaves ONE row behind");
  ok(zulassung.loadHeldGroupInvitations().length === 0, "2d·b and the waiting row is gone — the row changed its sentence, it did not double");
  // 2170p: the RAW key, not the projection — `loadDoneGroupInvitations` maps
  // down to two fields, so a name written into storage passed the old check.
  const roh = JSON.parse(store.get("aregoland_group_invitations_done") ?? "[]");
  ok(Array.isArray(roh) && roh.length === 1
     && JSON.stringify(Object.keys(roh[0]).sort()) === JSON.stringify(["at", "groupId"])
     && !store.get("aregoland_group_invitations_done").includes(GEHEIM_GRUPPE)
     && !store.get("aregoland_group_invitations_done").includes(GEHEIM_NAME)
     && !store.get("aregoland_group_invitations_done").includes(EVA.deviceId),
     "2d·c the stored entry keeps the identifier and a time, nothing else — no group name, no sender (R6)");
  ok(zulassung.doneInvitationLine(GRUPPE) === "kreis.guardianYesNoGroupRemoved",
     "2d·d a held yes plus a deletion note reads „Das Ja ist gekommen … Diese Gruppe hast du entfernt“");
  ok(/\backed\b/.test(text()) && !/\bnot_acked\b/.test(text()), "2d·e and the yes is still acknowledged on this path");
  const t2d = text();
  ok(!t2d.includes(GEHEIM_GRUPPE) && !t2d.includes(GEHEIM_NAME) && !t2d.includes(GRUPPE) && !t2d.includes(EVA.deviceId),
     "2d·f the diagnosis carries no name, no group name, no identifier (R2, S2)");
  // The branch is read off the holding at the time of looking, not stored: the
  // same row with no deletion note on this device reads the unconfirmed
  // sentence. The note is lifted at the tombstone store directly — through
  // `readmitGroup` the row itself goes (2d·u).
  grabsteine.clearTombstone(entfernung.GROUP_POT, GRUPPE);
  ok(zulassung.doneInvitationLine(GRUPPE) === "kreis.guardianYesNoGroupUnconfirmed",
     "2d·g without the deletion note the sentence is the unconfirmed one — read off the device, not stored");
  // Without a guardian's yes on this device the opener is the other one.
  ok(zulassung.doneInvitationLine("group-" + "e".repeat(50)) === "kreis.inviteDoneNoGroupUnconfirmed",
     "2d·h no yes held → „Auf diese Einladung musste niemand mehr antworten“");
  // Goes when the thing goes: a fresh invitation to the same group.
  einladungHalten();
  ok(zulassung.loadDoneGroupInvitations().length === 0, "2d·i a fresh invitation to the same group takes the row away");
  ok(zulassung.loadHeldGroupInvitations().length === 1, "2d·j and the waiting row stands in its place");
}

// ── 2170d: the row goes when the group comes into being after all ─────────
alsMia();
einladungHalten({ fromInvitation: false });
grabsteine.markTombstone(entfernung.GROUP_POT, GRUPPE, Date.now());
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
buehne(zulassung.loadDoneGroupInvitations().length === 1, "the row stands before the group comes");
// The note is lifted at the tombstone store, NOT through `readmitGroup` —
// otherwise that clearing answers first and the meta write is never measured
// on its own (2170p).
grabsteine.clearTombstone(entfernung.GROUP_POT, GRUPPE);
buehne(zulassung.loadDoneGroupInvitations().length === 1, "the row still stands before the group is written");
gruppenSpeicher.saveGroupMeta({ id: GRUPPE, name: "x", avatar: "", createdAt: new Date().toISOString() });
ok(zulassung.loadDoneGroupInvitations().length === 0, "2d·k the group came into being after all → the row goes");

// ── 2170p: the group arrives by the DEVICE SYNC → the row goes too ────────
//
// Finding of the Tester: `applyIncomingGroup` writes past `saveGroupMeta` and
// lifts the deletion note, so the row stood above the group and flipped to the
// unconfirmed sentence — a comparison this device never made.
alsMia();
einladungHalten({ fromInvitation: false });
grabsteine.markTombstone(entfernung.GROUP_POT, GRUPPE, Date.now());
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
buehne(zulassung.loadDoneGroupInvitations().length === 1, "the row stands before the sibling brings the group");
buehne(gruppenSpeicher.applyIncomingGroup({
  id: GRUPPE, name: "Gruppe vom Zweitgeraet", avatar: "", createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() + 60000).toISOString(), members: [{ deviceId: EVA.deviceId, displayName: "x" }],
}) === true, "the sibling's group really was taken in");
ok(!!gruppenSpeicher.loadGroupMeta(GRUPPE), "2d·s anchor: the group stands on this device");
ok(zulassung.loadDoneGroupInvitations().length === 0, "2d·t and the row that said none had come is gone");

// ── 2170p: the deletion note falls on its own → the row goes, it does not flip
alsMia();
einladungHalten({ fromInvitation: false });
grabsteine.markTombstone(entfernung.GROUP_POT, GRUPPE, Date.now());
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
buehne(zulassung.doneInvitationLine(GRUPPE) === "kreis.guardianYesNoGroupRemoved", "the row reads the removed branch");
entfernung.readmitGroup(GRUPPE);
ok(zulassung.loadDoneGroupInvitations().length === 0,
   "2d·u the note fell (an invitation came through) → the row goes instead of claiming „could not confirm“");

// ── 2170d: „Eintrag entfernen“ takes only the row ─────────────────────────
alsMia();
einladungHalten({ fromInvitation: false });
grabsteine.markTombstone(entfernung.GROUP_POT, GRUPPE, Date.now());
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
ok(zulassung.dismissDoneGroupInvitation(GRUPPE) === true, "2d·l the row can be cleared");
ok(zulassung.loadDoneGroupInvitations().length === 0, "2d·m and it is gone");
ok(zulassung.isGroupAdmittedByGuardian(GRUPPE), "2d·n and the stored yes stays");

// ── 2170d: clearing a WAITING invitation away produces no row ─────────────
alsMia();
einladungHalten();
ok(zulassung.dismissGroupInvitation(GRUPPE) === true, "2d·o anchor: the waiting invitation is cleared away");
ok(zulassung.loadDoneGroupInvitations().length === 0, "2d·p and no row comes back for what the person removed themselves");

// ── 2170d: the row cannot be stored → the waiting invitation STAYS (P16) ──
alsMia();
einladungHalten({ fromInvitation: false });
grabsteine.markTombstone(entfernung.GROUP_POT, GRUPPE, Date.now());
diag.clearProbe("guardian");
verweigert = "aregoland_group_invitations_done";
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
verweigert = null;
ok(zulassung.loadHeldGroupInvitations().length === 1, "2d·q a row that does not hold does not drop the waiting invitation");
ok(/\bnot_acked\b/.test(text()), "2d·r and the yes is not acknowledged, so the guardian's outbox delivers again");

// ── applied + acked: the whole way through ─────────────────────────────────
alsMia();
einladungHalten();
diag.clearProbe("guardian");
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
const gutText = text();
ok(/\bapplied\b/.test(gutText), "2·applied the good case says so too, not only the refusals");
ok(/\backed\b/.test(gutText), "2·acked and that it acknowledged — the guardian's outbox may let go");

// ── not_acked: applied, but a write was refused in between ────────────────
//
// The yes went through and is NOT acknowledged, so the guardian's outbox keeps
// delivering (**P16**). Two states one word apart, and neither said anything.
alsMia();
einladungHalten();
diag.clearProbe("guardian");
verweigert = "aregoland_chats";
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
verweigert = null;
const halbText = text();
ok(/\bapplied\b/.test(halbText), "2·not_acked anchor: the yes itself did go through");
ok(/\bnot_acked\b/.test(halbText), "2·not_acked and that it was NOT acknowledged stands there");
ok(!/\backed\b[^_]/.test(halbText.replace(/not_acked/g, "")), "2·not_acked and `acked` is not also claimed");

// ════════════════════════════════════════════════════════════════════════════
// 2b) THE SIBLINGS — the other four approval kinds, and the settings
// ════════════════════════════════════════════════════════════════════════════
//
// GROUP CREATE runs the whole chain like the group join above: its yes is built
// locally too, so a real signed package can be had here.
//
// CALENDAR, HOUSE and CONTACT are driven at the exits a package needs NO valid
// signature for. Their yes is minted behind a server endpoint (`approve-contact`,
// the house join), so a unit rig cannot produce a genuinely signed one — and a
// hand-built package would only ever reach `bad_signature`, which measures the
// wrong bolt. Said plainly rather than left looking complete: the exits BEHIND
// the signature are instrumented in those three handlers and are not measured
// here (2170).

const WUNSCH = "wish-" + "c".repeat(20);
alsMia();
buehne(zulassung.holdGroupCreation({
  requestId: WUNSCH, name: GEHEIM_GRUPPE,
  members: [{ deviceId: EVA.deviceId, displayName: GEHEIM_NAME }], requestedAt: Date.now(),
}), "the child holds its wish for a group");
alsVerwalter();
buehne(await freigabe.approveGroupCreateForChild({
  identity: loadIdentity(), childId: MIA.deviceId, requestId: WUNSCH,
  groupName: GEHEIM_GRUPPE, memberIds: [EVA.deviceId],
}), "the guardian could sign his yes to the creation");
const JA_ANLEGEN = outbox.loadGuardianDeliveries().find((i) => i.key === "groupcreate:" + WUNSCH).message;

async function anlegenLauf(nachricht, vorbereiten) {
  alsMia();
  zulassung.holdGroupCreation({
    requestId: WUNSCH, name: GEHEIM_GRUPPE,
    members: [{ deviceId: EVA.deviceId, displayName: GEHEIM_NAME }], requestedAt: Date.now(),
  });
  vorbereiten?.();
  diag.clearProbe("guardian");
  await handlerFuer(loadIdentity()).handleChildGroupCreateApproved(nachricht);
  return text();
}
const anlegenGut = await anlegenLauf(JA_ANLEGEN);
ok(/child←guardian child_group_create_approved/.test(anlegenGut), "2b·create the sibling writes its own kind");
ok(/\bapplied\b/.test(anlegenGut) && /\backed\b/.test(anlegenGut), "2b·create the good case says applied and acknowledged");
ok(/\bother_list\b/.test(await anlegenLauf(JA_ANLEGEN, () => {
  zulassung.holdGroupCreation({
    requestId: WUNSCH, name: GEHEIM_GRUPPE + " anders",
    members: [{ deviceId: EVA.deviceId, displayName: GEHEIM_NAME }], requestedAt: Date.now(),
  });
})), "2b·create a yes to ANOTHER list names exactly that — the bolt of 1730o");
ok(/\bno_held_invitation\b/.test(await anlegenLauf(JA_ANLEGEN, () => {
  zulassung.dropHeldGroupCreation(WUNSCH);
})), "2b·create a yes with no wish left says so");

// ── the three behind a server endpoint, at their signature-free exits ──────
const OHNE_SIG = { parent_id: PAPA.deviceId, child_id: MIA.deviceId, timestamp: new Date().toISOString() };
const GESCHWISTER = [
  ["child_calendar_sub_approved", (h, m) => h.handleChildCalendarSubApproved(m), { ...OHNE_SIG, space_id: "space-1" }],
  ["child_space_join_approved",   (h, m) => h.handleChildSpaceJoinApproved(m),   { ...OHNE_SIG, space_id: "space-1", gruender_id: EVA.deviceId }],
  ["child_contact_approved",      (h, m) => h.applyApprovedContact(m),           { ...OHNE_SIG, contact_device_id: EVA.deviceId }],
];
for (const [sorte, rufen, paket] of GESCHWISTER) {
  alsMia();
  diag.clearProbe("guardian");
  await rufen(handlerFuer(loadIdentity()), { ...paket, signature: undefined });
  ok(new RegExp(`child←guardian ${sorte}[^\\n]*unsigned`).test(text()), `2b·${sorte} an unsigned yes names its kind AND its exit`);

  alsMia();
  diag.clearProbe("guardian");
  await rufen(handlerFuer(loadIdentity()), { ...paket, signature: "sig", child_id: EVA.deviceId });
  ok(/\bnot_for_me\b/.test(text()), `2b·${sorte} a yes for another device says so`);

  alsMia({ fsk: 12 });
  diag.clearProbe("guardian");
  await rufen(handlerFuer(loadIdentity()), { ...paket, signature: "sig" });
  ok(/\bself_determined\b/.test(text()), `2b·${sorte} from 12 the refusal says WHY, not nothing`);
}

// ── settings: one funnel, and its reason travels ──────────────────────────
alsMia();
diag.clearProbe("guardian");
handlerFuer(loadIdentity()).handleChildSettingsUpdate({
  kategorie: "sprache", payload_encrypted: "PWCv1:x", guardian_id: PAPA.deviceId, timestamp: new Date().toISOString(),
});
// Waits on the handler's probe line, not a fixed 200 ms: under gate load the clock lost (2585).
{
  const bis = Date.now() + 10_000;
  while (!/child←guardian child_settings_update/.test(text()) && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
}
const einstellungText = text();
ok(/child←guardian child_settings_update/.test(einstellungText), "2b·settings the settings kind writes too");
ok(/refused/.test(einstellungText) && /no-signature/.test(einstellungText),
   "2b·settings and carries the funnel's own reason — a closed set of words, none of them an identifier");

// ════════════════════════════════════════════════════════════════════════════
// 3) THE PROMISE — no name, no group, no human identifier
// ════════════════════════════════════════════════════════════════════════════
for (const [seite, t] of [
  ["guardian", verwalterText1 + ackText + einstText],
  ["child", gutText + ohneText + anlegenGut + einstellungText + halbText],
]) {
  ok(!t.includes(GEHEIM_GRUPPE), `3·${seite} carries no group name`);
  ok(!t.includes(GEHEIM_NAME), `3·${seite} carries no display name`);
  ok(!t.includes(GRUPPE), `3·${seite} carries no group identifier`);
  ok(!t.includes(MIA.deviceId) && !t.includes(PAPA.deviceId) && !t.includes(EVA.deviceId),
     `3·${seite} carries no device identifier`);
}

// ════════════════════════════════════════════════════════════════════════════
// 4) COUNTER-PROBE — switched off, the category stays silent
// ════════════════════════════════════════════════════════════════════════════
//
// Without this everything above would be exactly as green if the probe wrote
// nothing at all and the text came from somewhere else (the path trap).
alsMia();
einladungHalten();
diag.setProbeEnabled("guardian", false);
diag.clearProbe("guardian");
await handlerFuer(loadIdentity()).handleChildGroupJoinApproved(JA);
ok(!/child←guardian/.test(text()), "4a switched off nothing is written — so 1–3 measured the probe, not a default");
alsVerwalter();
diag.setProbeEnabled("guardian", false);
diag.clearProbe("guardian");
outbox.enqueueGuardianDelivery(MIA.deviceId, SCHLUESSEL, JA);
ok(!/guardian→child/.test(text()), "4b and the guardian side is silent too");

console.log(`\n${pass} passed, ${fail} failed`);
if (process.env.KZ_MUTANT) process.exit(fail ? 1 : 0);

// ════════════════════════════════════════════════════════════════════════════
// 5) A MUTANT PER EXIT — every word above seen RED without its own probe call
// ════════════════════════════════════════════════════════════════════════════
//
// A green probe run is worth nothing on its own: a line can be green because
// something else wrote it, or because the rig never reached the bolt it is
// aimed at. So each probe call below is cut out of the source — ONLY the call,
// the control flow around it untouched, so the mutant silences this one exit
// and breaks nothing else — and the whole run above is repeated. It must go
// RED. A mutant that stays green means that word is measured by nothing.
if (!process.argv.includes("--mutants")) {
  console.log("\n(counter-measurement: npx tsx tests/guardian-answer-diag.smoke.mjs --mutants)");
  process.exit(fail ? 1 : 0);
}

const BEITRITT = "const handleChildGroupJoinApproved:";
const ANLEGEN = "const handleChildGroupCreateApproved:";
const KALENDER = "const handleChildCalendarSubApproved:";
const HAUS = "const handleChildSpaceJoinApproved:";
const KONTAKT = "const applyApprovedContact:";
const EINSTELLUNG = "const handleChildSettingsUpdate:";

// [file, region (search starts there), the exact call, name]
const MUTANTEN = [
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'no_identity');", "join · no_identity"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'self_determined');", "join · self_determined"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'no_subject');", "join · no_subject"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'not_for_me');", "join · not_for_me"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'unsigned');", "join · unsigned"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, getVerwalter().includes(parentId) ? 'guardian_not_confirmed' : 'not_my_guardian');", "join · not_my_guardian + guardian_not_confirmed"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'no_guardian_key');", "join · no_guardian_key"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'bad_signature');", "join · bad_signature"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'replay');", "join · replay"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'not_stored');", "join · not_stored"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'applied');", "join · applied"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'apply_null');", "join · apply_null"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'no_held_invitation');", "join · no_held_invitation"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'acked');", "join · acked"],
  [KIND_DATEI, BEITRITT, "logGuardianAnswerIn(SORTE, 'not_acked');", "join · not_acked"],
  [KIND_DATEI, ANLEGEN, "logGuardianAnswerIn(SORTE, 'other_list');", "create · other_list"],
  [KIND_DATEI, ANLEGEN, "logGuardianAnswerIn(SORTE, 'applied');", "create · applied"],
  [KIND_DATEI, ANLEGEN, "logGuardianAnswerIn(SORTE, 'no_held_invitation');", "create · no_held_invitation"],
  [KIND_DATEI, ANLEGEN, "logGuardianAnswerIn(SORTE, 'acked');", "create · acked"],
  [KIND_DATEI, KALENDER, "logGuardianAnswerIn(SORTE, 'unsigned');", "calendar · unsigned"],
  [KIND_DATEI, KALENDER, "logGuardianAnswerIn(SORTE, 'not_for_me');", "calendar · not_for_me"],
  [KIND_DATEI, KALENDER, "logGuardianAnswerIn(SORTE, 'self_determined');", "calendar · self_determined"],
  [KIND_DATEI, HAUS, "logGuardianAnswerIn(SORTE, 'unsigned');", "house · unsigned"],
  [KIND_DATEI, HAUS, "logGuardianAnswerIn(SORTE, 'not_for_me');", "house · not_for_me"],
  [KIND_DATEI, HAUS, "logGuardianAnswerIn(SORTE, 'self_determined');", "house · self_determined"],
  [KIND_DATEI, KONTAKT, "logGuardianAnswerIn(SORTE, 'unsigned');", "contact · unsigned"],
  [KIND_DATEI, KONTAKT, "logGuardianAnswerIn(SORTE, 'not_for_me');", "contact · not_for_me"],
  [KIND_DATEI, KONTAKT, "logGuardianAnswerIn(SORTE, 'self_determined');", "contact · self_determined"],
  [KIND_DATEI, EINSTELLUNG, "logGuardianAnswerIn(SORTE, 'refused', urteil.reason);", "settings · refused"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(
    deliveryKind(message),
    platz === "stored" ? "queued" : platz === "shelved" ? "queued_on_shelf" : "refused_not_stored",
    heldDeviceCount(key),
  );`, "outbox · queued / queued_on_shelf / refused_not_stored"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(deliveryKind(message), raus ? "sent_over_own_link" : "not_sent_no_link");`, "outbox · sent_over_own_link + not_sent_no_link"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(deliveryKind(message), "handed_to_relay");`, "outbox · handed_to_relay"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(deliveryKind(item.message), "stale_resend_marked");`, "outbox · stale_resend_marked"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(deliveryKind(item.message), "stale_dropped");`, "outbox · stale_dropped"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(deliveryKind(item.message), "resent", heldDeviceCount(item.key));`, "outbox · resent"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(kind, "acked", heldDeviceCount(key));`, "outbox · acked"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(kind, "ack_unsigned");`, "outbox · ack_unsigned"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(kind, "ack_unknown");`, "outbox · ack_unknown"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(kind, "ack_foreign_key");`, "outbox · ack_foreign_key"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(kind, "ack_bad_signature");`, "outbox · ack_bad_signature"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(kind, "ack_replay");`, "outbox · ack_replay"],
  [OUTBOX_DATEI, null, `logGuardianAnswerOut(deliveryKind(item.message), "given_up");`, "outbox · given_up"],
  [OUTBOX_DATEI, null, `for (const kind of raeumte) logGuardianAnswerOut(kind, "superseded");`, "outbox · superseded"],
];

// THE WAY BACK is a plain COPY, not git: a worktree under /tmp can lose its
// registration to a `git worktree prune` anywhere else, and then `git checkout`
// reverts nothing while every test keeps running. And the reset is CHECKED
// after each round, never assumed — a stacked mutant makes every later round
// meaningless while it still looks like a measurement.
const sicherung = new Map();
for (const datei of new Set(MUTANTEN.map((m) => m[0]))) {
  const kopie = join(WURZEL, `.heil-${process.pid}-` + datei.split("/").pop());
  copyFileSync(datei, kopie);
  sicherung.set(datei, kopie);
}
const aufraeumen = () => {
  for (const [datei, kopie] of sicherung) {
    if (existsSync(kopie)) { copyFileSync(kopie, datei); unlinkSync(kopie); }
  }
};
process.on("exit", aufraeumen);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(1));

let mutPass = 0, mutFail = 0;
console.log("\n── counter-measurement: every exit silenced once ──");
for (const [datei, region, ruf, name] of MUTANTEN) {
  const heil = readFileSync(sicherung.get(datei), "utf8");
  const ab = region ? heil.indexOf(region) : 0;
  const pos = ab < 0 ? -1 : heil.indexOf(ruf, ab);
  if (ab < 0 || pos < 0) {
    console.error(`  NOT PLACED  ${name} — the call is not in the source verbatim`);
    mutFail++;
    continue;
  }
  writeFileSync(datei, heil.slice(0, pos) + heil.slice(pos + ruf.length));
  let rot = false, ausgabe = "";
  try {
    execFileSync("npx", ["tsx", fileURLToPath(import.meta.url)], {
      cwd: WURZEL, stdio: "pipe", env: { ...process.env, KZ_MUTANT: "1" },
    });
  } catch (e) { rot = true; ausgabe = String(e.stdout ?? "") + String(e.stderr ?? ""); }
  copyFileSync(sicherung.get(datei), datei);
  if (readFileSync(datei, "utf8") !== heil) {
    console.error(`RESET FAILED after ${name} — stopping, every later round would be stacked`);
    process.exit(1);
  }
  // A mutant that takes the STAGE down proves nothing about the probe: it has
  // to fail on a `FAIL:` line, not on a crash or a stage that no longer stands.
  const echt = rot && /^FAIL:/m.test(ausgabe) && !/STAGE DOES NOT STAND/.test(ausgabe);
  if (echt) { mutPass++; console.log(`  red   ${name}`); }
  else if (rot) { mutFail++; console.error(`  BROKE ${name} — red for the wrong reason, this measures nothing`); }
  else { mutFail++; console.error(`  GREEN ${name} — this word is measured by NOTHING above`); }
}
console.log(`\n${mutPass} mutants red, ${mutFail} not`);
process.exit(fail || mutFail ? 1 : 0);
