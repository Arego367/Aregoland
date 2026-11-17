// The guardian's request for a group invitation — from the child device into
// the guardian's inbox, across two contexts (2025, Support #128).
//
// THE REPORT: a father invites his children into a group. On their devices the
// invitation stands and says the guardian has to confirm. On his side nothing
// ever arrives — no toast, no card in the family tab. The child waits for a
// question nobody was ever asked, and neither side can see it (**P16**).
//
// Card 11.45 named this gap itself: „Not covered by a run: the family tab card
// … and the delivery between two real devices." Every existing run cuts the
// invitation path out of the hook and stops at the child's outbox. This one
// carries the request the whole way, with real keys and real envelopes:
//
//   parkGroupInvitation → relay outbox → sealForRecipients → the wire frame
//   → openGuardianRelay → handleGuardianRelay → handleChildGroupJoinRequest
//   → `aregoland_parent_group_join_inbox` → what the family tab renders.
//
// IT STARTS IN THE BROKEN STATE, not after waiting for a healthy one: the first
// measurement is the envelope that does not fit. Whoever polls until the line
// is good has written the bug out of the test.
//
// WHAT WAS WRONG, and what each block holds down:
//
//  1. THE ENVELOPE HAS A FIXED SIZE AND REFUSES BY THROWING. A group invitation
//     whose member names did not fit threw inside the flush — and the throw did
//     not end that one message, it ended the run. Everything else waiting from
//     that child stayed lying, silently and for ever. Measured before the fix:
//     ZERO frames instead of two.
//  2. TWO CALLERS MEASURED AGAINST THE WRONG LIMIT — „the server refuses above
//     8192 characters", while the envelope holds 2044. Four times too generous.
//  3. `guardianAsked` RECORDED THE INTENTION, NOT THE FACT. It was written from
//     the verdict („a guardian ought to be asked"), before the sending could
//     fail. Once set, `drainHeldGroupInvitations` left the invitation alone for
//     ever — so a request that never entered the queue was never retried, and
//     the Kreis went on saying „waiting for the guardian".
//
// Runs as:  npx tsx tests/guardian-group-request.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
let refuse = null; // key substring the storage refuses, to drive a full device
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuse && String(k).includes(refuse)) throw new Error("QuotaExceededError");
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
globalThis.WebSocket = { OPEN: 1 };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const outbox = await import("../src/app/lib/guardian-relay-outbox.ts");
const krypto = await import("../src/app/lib/guardian-relay-crypto.ts");
const { queryCard: coreQuery, CoreCard: CoreCards } = await import("../src/app/lib/core/app-core.ts");
// 4456bs: the envelope limit is the core's value.
const GUARDIAN_RELAY_PAYLOAD_LIMIT = coreQuery(CoreCards.Account, { guardianRelay: { q: "defaults" } }).payloadLimit;
const parentInbox = await import("../src/app/lib/parent-inbox.ts");
const aufnahme = await import("../src/app/lib/group-guardian-admission.ts");
const { parkGroupInvitation, drainHeldGroupInvitations } = await import("../src/app/lib/group-invitation-apply.ts");
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
const { subscribeAppToast, hideAppToast } = await import("../src/app/lib/app-toast.ts");
const { setProbeEnabled, clearProbe, getProbeText } = await import("../src/app/lib/diagnostics.ts");

// Der Toast läuft NICHT über den Kontext, den der Hook bekommt, sondern über den
// zentralen Stapel — dort wird er gemessen und nicht an einer nachgebauten
// Stelle daneben.
let toastStapel = [];
subscribeAppToast((liste) => { toastStapel = liste.map((x) => x.text); });

async function echtesGeraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}

const MIA = await echtesGeraet("Mia");          // the child
const PAPA = await echtesGeraet("Papa");        // the guardian, anchored slot device
const PAPA_TABLET = await echtesGeraet("Papa Tablet"); // his second device
const EVA = await echtesGeraet("Eva");          // a third person who invites

const RELAY_STORE = "aregoland_pending_guardian_relays";

/** The child's device. Mia is 6, Papa is anchored and confirmed. */
const { proveRoster } = await import("./harness/prove-roster.mjs");

/** 4456bc: only a PROVEN list counts — Papa's second device arrives the app's way. */
async function alsMia({ zweitgeraet = false } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    ...MIA, is_child: true, guardians: [PAPA.deviceId], guardian_confirmed: true,
  }));
  saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: PAPA.deviceId, displayName: "Papa", publicKeyJwk: PAPA.publicKeyJwk },
  ]));
  if (zweitgeraet) {
    // What `device-roster-share.ts` takes in once Papa's devices met Mia's — proven.
    await proveRoster(PAPA, [PAPA_TABLET]);
  }
}

/** A guardian device — `geraet` is the one holding the screen. */
let alsVerwalter = function (geraet) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ ...geraet }));
  store.set("aregoland_linked_children", JSON.stringify([
    { childId: MIA.deviceId, displayName: "Mia", fskLevel: 6 },
  ]));
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" });
};

function einladung({ von, mitglieder, name = "Familie" }) {
  return {
    groupId: "group-g" + "a".repeat(48),
    name,
    avatar: "",
    members: [...mitglieder, { deviceId: MIA.deviceId, displayName: "Mia" }],
    senderDeviceId: von.deviceId,
    founderProof: null,
    fromInvitation: true,
    heldAt: Date.now(),
  };
}

/** Everything the child's queue can get out right now, as wire frames. */
async function versendeteRahmen({ online }) {
  const rahmen = [];
  globalThis.__aregolandWs = { readyState: 1, send: (s) => rahmen.push(JSON.parse(s)) };
  outbox.noteGuardianPresence(online);
  await outbox.flushGuardianRelayOutbox();
  return rahmen;
}

/** Hand a wire frame to a guardian device and read what its inbox holds after. */
async function beiVerwalter(geraet, rahmen, { von = MIA.deviceId } = {}) {
  alsVerwalter(geraet);
  hideAppToast();
  const handlers = createChildActionHandlers({
    identity: loadIdentity(),
    manager: null,
    updateContactStatus: () => {},
    setContactsVersion: () => {},
    setChatListVersion: () => {},
  });
  setProbeEnabled("guardian", true);
  clearProbe("guardian");
  handlers.handleGuardianRelay({ child_id: von, sealed: rahmen.sealed });
  // Gewartet wird auf das Aufschließen (ein Umschlag je Verwalter-Gerät,
  // nacheinander durchprobiert), nicht auf den Zustand, um den es hier geht.
  // Wer bis zum guten Zustand pollt, misst nur den, der schon steht. Das Ende
  // des Aufschließens sagt der Handler selbst in seiner Sonden-Zeile; alles
  // danach läuft ohne `await` durch. Bis 2558 stand hier eine feste Uhr
  // (600 ms) — auf einer belasteten Maschine reichte sie für das zweite Gerät
  // nicht, und 5b wurde rot, ohne dass am Code etwas falsch war.
  const bis = Date.now() + 20000;
  while (!/unsealed|not_for_me|dropped_child_mismatch/.test(getProbeText("guardian", "smoke")) && Date.now() < bis) {
    await new Promise((r) => setTimeout(r, 10));
  }
  await new Promise((r) => setTimeout(r, 0));
  const inbox = parentInbox.loadPendingChildGroupJoinRequests();
  return { inbox, toasts: [...toastStapel] };
}

// EIN ZEICHEN IST NICHT EIN BYTE, und daran ging es kaputt: die Namen sind auf
// 40 ZEICHEN gekappt, der Umschlag zählt BYTES. Ein Blumen-Zeichen im
// Anzeigenamen kostet vier davon — verbreitet genug, dass eine Schulklasse sie
// reihum trägt. Sechzehn solche Namen sprengen den Umschlag um ein Sechstel.
const vieleMitglieder = (n) => Array.from({ length: n }, (_, i) => ({
  deviceId: String(i).padStart(2, "0").repeat(12),
  displayName: `L${i} ` + "🌸".repeat(17),
}));

// ── 0) The stage: the child really can reach its guardian ───────────────────
alsMia();
buehne(krypto.guardianRecipients().length === 1, "the child holds a key for its guardian device");
buehne(krypto.guardianRecipients()[0].deviceId === PAPA.deviceId, "and it is the anchored one");
buehne(aufnahme.groupAdmission() === "guardian", "and the verdict is: the guardian decides");

// ── 1) THE BROKEN STATE FIRST: an envelope that does not fit ────────────────
//
// Another request is already waiting — the message that used to be taken down
// with the group invitation (it was a level request until 2990, which is gone).
// The group comes second, and it is big.
alsMia();
parentInbox.requestSpaceJoinApproval({ spaceId: "haus-kal", spaceName: "Kal", gruenderId: EVA.deviceId, sealed: "s" });
buehne(outbox.loadGuardianRelays().length === 1, "the house request is waiting");
const grosseEinladung = einladung({ von: EVA, mitglieder: vieleMitglieder(16), name: "Klassenchat 4b — alle Kinder" });
parkGroupInvitation(grosseEinladung, { me: MIA.deviceId, inviterName: "Eva" });

const grosseRahmen = await versendeteRahmen({ online: [PAPA.deviceId] });
ok(grosseRahmen.length === 2, "1a a group invitation too big for the envelope takes NOTHING else down (2 frames, not 0)");
ok(outbox.loadGuardianRelays().some((i) => i.key.startsWith("group_join_request:")),
  "1b and the request itself is really in the queue, not dropped");
{
  const gehalten = aufnahme.heldGroupInvitation(grosseEinladung.groupId);
  ok(gehalten?.guardianAsked === true, "1c the invitation is marked asked — because it really went out");
}
{
  // The names gave way, the count did not: the guardian still sees how big the
  // group is, which is what he decides about.
  let eintrag = null;
  for (const rahmen of grosseRahmen) {
    const { inbox } = await beiVerwalter(PAPA, rahmen);
    const treffer = inbox.find((e) => e.groupId === grosseEinladung.groupId);
    if (treffer) { eintrag = treffer; break; }
  }
  ok(!!eintrag, "1d the big invitation ARRIVES in the guardian's inbox");
  ok(eintrag?.memberCount === 16, "1e and it carries the FULL member count — how big the group is, is what he decides about");
  ok((eintrag?.members.length ?? 99) < 16, "1f while the NAMES gave way, because names are the part that may give way");
}

// ── 2) The envelope limit is asked, not guessed ─────────────────────────────
ok(typeof GUARDIAN_RELAY_PAYLOAD_LIMIT === "number" && GUARDIAN_RELAY_PAYLOAD_LIMIT === 2044,
  "2a the one real limit is exported and is the envelope's, not the server's 8192");
ok(krypto.guardianRelayPayloadFits({ t: "x" }) === true, "2b a small payload fits");
ok(krypto.guardianRelayPayloadFits({ t: "x", fuellung: "ü".repeat(1100) }) === false,
  "2c and 1100 umlaut characters do NOT — counted in bytes, as the envelope counts");
{
  // MUTANT held down: whoever queues something unsealable must be refused at the
  // door, where somebody is still listening — not at the send, where nobody is.
  alsMia();
  ok(outbox.enqueueGuardianRelay({ t: "space_join_request", space_id: "h", fuell: "x".repeat(4000) }) === false,
    "2d the queue refuses what could never be sealed");
  ok(outbox.loadGuardianRelays().length === 0, "2e and nothing of it stays lying");
}

// ── 3) The ordinary way, end to end, two contexts ───────────────────────────
alsMia();
const kleineEinladung = einladung({ von: EVA, mitglieder: [{ deviceId: EVA.deviceId, displayName: "Eva" }] });
parkGroupInvitation(kleineEinladung, { me: MIA.deviceId, inviterName: "Eva" });
const rahmen3 = await versendeteRahmen({ online: [PAPA.deviceId] });
buehne(rahmen3.length === 1, "one frame goes out");
const kindWelt3 = new Map(store);
{
  const { inbox, toasts } = await beiVerwalter(PAPA, rahmen3[0]);
  ok(inbox.length === 1 && inbox[0].groupId === kleineEinladung.groupId,
    "3a a third person invites the child: the request lands in the guardian's inbox");
  ok(inbox[0].childId === MIA.deviceId, "3b for the right child");
  ok(inbox[0].inviterId === EVA.deviceId, "3c and names who invited");
  ok(toasts.length === 1, "3d and the guardian is told, not only the store written");
}

// ── 4) The case from the report: the GUARDIAN invites his own child ─────────
alsMia();
const papasEinladung = einladung({ von: PAPA, mitglieder: [{ deviceId: PAPA.deviceId, displayName: "Papa" }], name: "Familie Wilkat" });
parkGroupInvitation(papasEinladung, { me: MIA.deviceId, inviterName: "Papa" });
const rahmen4 = await versendeteRahmen({ online: [PAPA.deviceId] });
ok(rahmen4.length === 1, "4a the guardian inviting his own child still sends a request");
{
  const { inbox } = await beiVerwalter(PAPA, rahmen4[0]);
  ok(inbox.length === 1, "4b and it reaches his own family tab — he is asked about his own invitation");
  ok(inbox[0].inviterId === PAPA.deviceId, "4c named as the inviter he is");
}

// ── 5) The guardian is holding his SECOND device ───────────────────────────
await alsMia({ zweitgeraet: true });
buehne(krypto.guardianRecipients().length === 2, "the child knows both of Papa's devices");
const einladung5 = einladung({ von: EVA, mitglieder: [{ deviceId: EVA.deviceId, displayName: "Eva" }] });
parkGroupInvitation(einladung5, { me: MIA.deviceId, inviterName: "Eva" });
const rahmen5 = await versendeteRahmen({ online: [PAPA_TABLET.deviceId] });
ok(rahmen5.length === 1 && rahmen5[0].sealed.length === 2,
  "5a one frame with an envelope for EVERY guardian device — the count is not a counter for the server");
{
  const { inbox } = await beiVerwalter(PAPA_TABLET, rahmen5[0]);
  ok(inbox.length === 1, "5b the device he actually holds opens it, not only the anchored slot device");
}
{
  const { inbox } = await beiVerwalter(PAPA, rahmen5[0]);
  ok(inbox.length === 1, "5c and so does the anchored one — both, not one of them");
}

// ── 6) A forged request for somebody else's child is not taken ──────────────
{
  const { inbox } = await beiVerwalter(PAPA, rahmen5[0], { von: EVA.deviceId });
  ok(inbox.length === 0, "6a a request whose outer child is not mine creates nothing (isMyChild)");
}

// ── 6b) 4351a: a sister device of the child sends what another device sealed ──
// The child's queue travels to its own devices; a sealed entry goes out
// verbatim, so its inner `child_id` names the device it was sealed on. The
// guardian takes it when the sending device is ANOTHER device of the same
// child (same group in the linked-children list), files it under the inner
// device — and still drops it when the sender is a different child of his.
// Counter-probes (4351a, measured by hand, each reverted): the old strict
// `inner !== outer` check back → 6b red; the check dropped entirely → 6c red.
{
  const MIA_TABLET = await echtesGeraet("Mia Tablet");
  const LEO = await echtesGeraet("Leo");
  const alsVerwalterVorher = alsVerwalter;
  const mitGeschwistern = (geraet) => {
    alsVerwalterVorher(geraet);
    store.set("aregoland_linked_children", JSON.stringify([
      { childId: MIA.deviceId, displayName: "Mia", fskLevel: 6, groupId: "grp-mia" },
      { childId: MIA_TABLET.deviceId, displayName: "Mia", fskLevel: 6, groupId: "grp-mia" },
      { childId: LEO.deviceId, displayName: "Leo", fskLevel: 6, groupId: "grp-leo" },
    ]));
  };
  // `beiVerwalter` sets the guardian up itself; wrap it so the list above stands.
  alsVerwalter = mitGeschwistern;
  try {
    const { inbox } = await beiVerwalter(PAPA, rahmen5[0], { von: MIA_TABLET.deviceId });
    ok(inbox.length === 1 && inbox[0].childId === MIA.deviceId,
      "6b a sister device of the child delivers the sealed request — filed under the device it was sealed on");
    const leo = await beiVerwalter(PAPA, rahmen5[0], { von: LEO.deviceId });
    ok(leo.inbox.length === 0 && /dropped_child_mismatch/.test(getProbeText("guardian", "smoke")),
      "6c the same envelope from ANOTHER child of mine is still dropped (not a sibling)");
  } finally {
    alsVerwalter = alsVerwalterVorher;
  }
}

// ── 7) `guardianAsked` IS THE FACT, NOT THE INTENTION ──────────────────────
//
// The device cannot keep the queue. Before 2025 the mark was set anyway, the
// request was gone, and nothing ever asked again — the child waited for ever.
alsMia();
refuse = RELAY_STORE;
const einladung7 = einladung({ von: EVA, mitglieder: [{ deviceId: EVA.deviceId, displayName: "Eva" }] });
parkGroupInvitation(einladung7, { me: MIA.deviceId, inviterName: "Eva" });
{
  // Der Schlüssel-Speicher hat die Bitte NICHT genommen. Das Nachhol-Brett
  // (1889x) fängt sie für diese Sitzung auf — kein Totalverlust also, aber auch
  // keine Ablage, die einen Neustart übersteht. Genau diesen Unterschied muss
  // die Marke abbilden, und vor 2025 tat sie es nicht.
  const gehalten = aufnahme.heldGroupInvitation(einladung7.groupId);
  ok(gehalten?.guardianAsked === false,
    "7a the request did not reach the key store, so the invitation is NOT marked asked");
  ok(gehalten?.guardianAsked !== true,
    "7b the mark reads the answer, not the wish — it stood on `true` here before 2025 and stranded the invitation");
}
refuse = null;
await drainHeldGroupInvitations({ deviceId: MIA.deviceId, displayName: "Mia" });
ok(outbox.loadGuardianRelays().some((i) => i.key.startsWith("group_join_request:")),
  "7c and the next start asks again — the invitation is not stranded for ever");
{
  const gehalten = aufnahme.heldGroupInvitation(einladung7.groupId);
  ok(gehalten?.guardianAsked === true, "7d now it is marked, because now it is true");
}
{
  const rahmen = await versendeteRahmen({ online: [PAPA.deviceId] });
  const { inbox } = await beiVerwalter(PAPA, rahmen[0]);
  ok(inbox.length === 1, "7e and the request that was once lost reaches the guardian");
}

// ── 8) The wish to CREATE a group measures against the same envelope ────────
{
  const { requestGroupCreation } = await import("../src/app/lib/group-create-request.ts");
  alsMia();
  const viele = vieleMitglieder(28).map((m) => ({ deviceId: m.deviceId, displayName: m.displayName }));
  const ergebnis = requestGroupCreation({ name: "Ganze Klasse", members: viele });
  ok(ergebnis.kind === "too_many",
    "8a a wish whose full member list bursts the envelope is refused WITH a reason, not queued to die");
  ok(aufnahme.loadHeldGroupCreations().length === 0,
    "8b and no wish stands on the device waiting for a question nobody can ask");
  const klein = requestGroupCreation({ name: "Vier Freunde", members: viele.slice(0, 4) });
  ok(klein.kind === "held", "8c a wish that fits still stands");
  ok(outbox.loadGuardianRelays().some((i) => i.key.startsWith("group_create_request:")),
    "8d and its request is really queued");
}

// ── 9) AN ENTRY THAT IS ALREADY ON THE DEVICE, FROM BEFORE THE DOOR ────────
//
// The door above (2d) keeps new oversized entries out. It cannot do anything
// about the ones an OLDER version of the app already wrote to this device —
// and what once lies on a device stays readable (**S15**). Such an entry still
// throws at the seal, and the guard that matters then is the one AROUND EACH
// ENTRY: it stays lying and everything else goes on running. Without it, one
// leftover from an update silences the child's whole bridge for ever.
{
  alsMia();
  const zuGross = {
    key: "group_join_request:alt",
    payload: { t: "group_join_request", group_id: "group-g" + "a".repeat(48), group_name: "Alt", inviter_id: "x".repeat(24), inviter_name: "X", member_count: 40, members: vieleMitglieder(40) },
    createdAt: Date.now(),
    relayId: "a".repeat(24),
    deliveredTo: [],
  };
  // Direkt in den Speicher gelegt, an der Tür vorbei — genau so, wie eine
  // ältere Fassung es hinterlassen hätte.
  store.set(RELAY_STORE, JSON.stringify([zuGross]));
  buehne(outbox.loadGuardianRelays().length === 1, "the leftover entry lies on the device");
  parentInbox.requestSpaceJoinApproval({ spaceId: "haus-kal", spaceName: "Kal", gruenderId: EVA.deviceId, sealed: "s" });
  buehne(outbox.loadGuardianRelays().length === 2, "and a fresh message is queued behind it");
  const rahmen = await versendeteRahmen({ online: [PAPA.deviceId] });
  ok(rahmen.length === 1, "9a the leftover entry stays lying and does NOT take the message behind it down");
  // Noch im Kind-Zusammenhang gefragt — der Wechsel zum Verwalter-Gerät unten
  // leert diesen Speicher.
  ok(outbox.loadGuardianRelays().some((i) => i.key === "group_join_request:alt"),
    "9b the leftover stays in the queue — it is not thrown away either");
  const offen = await beiVerwalter(PAPA, rahmen[0]);
  ok(offen.inbox.length === 0 && toastStapel.length === 1,
    "9c what went out is the fresh message, and the guardian gets it");
}

// ── 10) THE SENTENCE THE CHILD READS ───────────────────────────────────────
//
// Everything above measures the DATA half: `guardianAsked` is the fact, the
// request really goes out, the guardian really gets it. The half a person
// actually reads was held by nothing until 2025g — the tester put the Kreis
// line back to its pre-fix shape (the `guardianAsked === false` branch simply
// deleted, so it always says somebody is deciding) and every run here stayed
// green. That is the same defect as the one above, one layer further out.
//
// The decision now lives in `heldInvitationLine` and is measured on the two
// invitations this run really produced: the one whose queueing failed (§7) and
// one that really went out. The KEY and the German SENTENCE both, because a
// right key in front of a wrong sentence is still a wrong statement.
{
  const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
  const satz = (key) => key.split(".").reduce((n, teil) => (n == null ? null : n[teil]), de);

  // Die Gegenprobe zuerst: der Satz von VOR der Reparatur steht wirklich in
  // de.json und ist wirklich auffindbar. Ohne sie wäre „sagt nicht, dass
  // jemand entscheidet" auch dann grün, wenn hier gar nichts nachgeschlagen
  // würde (die Pfad-Falle: ein Pfad, den es nicht gibt, antwortet mit genau
  // dem Wert, den man befürchtet).
  buehne(typeof satz("kreis.inviteWaitingGuardian") === "string", "the German sentences are findable at all");
  buehne(satz("kreis.inviteWaitingGuardian").includes("Wartet auf das Ja"),
    "and the pre-fix sentence really reads „Wartet auf das Ja“ — so the check below can fail");

  // (a) Die Bitte ging NICHT raus — das ist Support #128 beim Kind.
  alsMia();
  refuse = RELAY_STORE;
  const gescheitert = einladung({ von: EVA, mitglieder: [{ deviceId: EVA.deviceId, displayName: "Eva" }] });
  parkGroupInvitation(gescheitert, { me: MIA.deviceId, inviterName: "Eva" });
  refuse = null;
  const markeAus = aufnahme.heldGroupInvitation(gescheitert.groupId)?.guardianAsked;
  buehne(markeAus === false, "the stage stands: the mark really says the request did not go out");
  const zeileAus = aufnahme.heldInvitationLine({
    admission: aufnahme.groupAdmission(), guardianAsked: markeAus, guardianName: "Papa", isChild: true,
  });
  ok(zeileAus.key === "kreis.inviteNotAsked",
    "10a a request that never went out does NOT say a guardian is deciding");
  ok(!satz(zeileAus.key).includes("Wartet auf das Ja"),
    "10b and the sentence the child reads really says something else — the key alone is not the statement");
  ok(!zeileAus.params, "10c and it names nobody, because nobody was asked");

  // (b) Die Bitte ging raus — dann darf der Satz den Verwalter nennen.
  alsMia();
  const raus = einladung({ von: EVA, mitglieder: [{ deviceId: EVA.deviceId, displayName: "Eva" }] });
  parkGroupInvitation(raus, { me: MIA.deviceId, inviterName: "Eva" });
  const markeAn = aufnahme.heldGroupInvitation(raus.groupId)?.guardianAsked;
  buehne(markeAn === true, "the stage stands: this one really went out");
  const zeileAn = aufnahme.heldInvitationLine({
    admission: aufnahme.groupAdmission(), guardianAsked: markeAn, guardianName: "Papa", isChild: true,
  });
  ok(zeileAn.key === "kreis.inviteWaitingGuardian" && zeileAn.params?.name === "Papa",
    "10d a request that really went out names the guardian who is deciding");
  ok(satz(zeileAn.key).includes("Wartet auf das Ja"), "10e and that sentence really is the waiting one");

  // (c) EIN FEHLENDER Vermerk ist kein GESCHEITERTER. Einträge von vor 1950
  // tragen gar keine Marke; die Warteschlange fragt dann beim nächsten Start
  // einfach neu. Der Satz darf trotzdem nicht behaupten, das Gerät sei voll —
  // das wäre dieselbe unwahre Zusage in die andere Richtung (**P16**).
  ok(aufnahme.heldInvitationLine({ admission: "guardian", guardianAsked: undefined, guardianName: "Papa", isChild: true }).key
      === "kreis.inviteWaitingGuardian",
    "10f a MISSING mark is not a failed one — no cause is claimed that was never measured");

  // (d) Die übrigen Fälle, und dass jeder Schlüssel wirklich einen Satz trifft.
  // Der Aufruf steht seit 2025g mit einem GERECHNETEN Schlüssel im Schirm —
  // `i18n-missing-keys.smoke.mjs` überspringt solche Aufrufe still (bewusste
  // Lücke dort). Also wird hier nachgeschlagen, sonst prüft es niemand.
  const alle = [
    aufnahme.heldInvitationLine({ admission: "guardian", guardianAsked: true, guardianName: null, isChild: true }),
    aufnahme.heldInvitationLine({ admission: "none", guardianAsked: true, guardianName: null, isChild: true }),
    aufnahme.heldInvitationLine({ admission: "none", guardianAsked: true, guardianName: null, isChild: false }),
    aufnahme.heldInvitationLine({ admission: "self", guardianAsked: true, guardianName: "Papa", isChild: false }),
    zeileAus, zeileAn,
  ];
  ok(alle[0].key === "kreis.inviteWaitingGuardianNoName", "10g a guardian without a name is still one");
  ok(alle[1].key === "kreis.inviteNeedsGuardian" && alle[2].key === "kreis.inviteNeedsLevel",
    "10h and where nobody can decide, the child hears about a guardian and a grown account about its level");
  ok(alle[3].key === "kreis.inviteArriving", "10i while whoever decides for themselves only waits for it to arrive");
  const ohneSatz = alle.filter((z) => typeof satz(z.key) !== "string");
  ok(ohneSatz.length === 0,
    `10j every one of these keys really hits a sentence in de.json — ${ohneSatz.map((z) => z.key).join(", ") || "all six"}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
