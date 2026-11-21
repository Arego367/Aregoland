// Die Gruppen-Einladung, von der Absenderin bis auf das Gerät des Eingeladenen (1950).
//
// Aras' Bericht: „Ich habe Emma und Mia in eine Gruppe eingeladen aber die
// sehen das nicht, auf ihr Handy gibt es nicht. Ich musste auch nichts
// bestätigen oder so, also die Einladung ist einfach nicht gekommen."
//
// Zwei Hälften, und beide laufen hier über die ECHTEN Module, nicht über einen
// Nachbau:
//
//  1. ABSENDER — `createGroupWithCard` und danach `announceNewGroup` samt
//     `dispatchGroupEvent`, beide AUS `App.tsx` GESCHNITTEN (über den
//     TypeScript-Parser, nicht über Klammer-Zählen). Durch die Zustell-Tür
//     (`openDirectFanout`, Zeile `group-timeline`), mit der echten Abrechnung
//     (`settleGroupFanout`) und der echten Outbox. Attrappe ist allein die
//     Leitung: sie sagt je Mitglied, ob es gerade erreichbar war.
//  2. EMPFÄNGER — dasselbe Paket, das oben über die Leitung ging, in den aus
//     dem Hook geschnittenen `onGroupEvent`-Weg, für jede Gestalt, in der ein
//     Konto sein kann.
//
// WAS DER LAUF FESTHÄLT. Die Einladung geht hinaus und wird geparkt, wenn
// niemand erreichbar ist (Hälfte 1). Und sie verschwindet auf der Gegenseite
// bei KEINEM Urteil still (Hälfte 2): `self` legt an, `guardian` fragt,
// und `none` — ein Kind ohne Verwalter, ein Kind mit unbestätigtem Verwalter,
// ein Konto ohne jeden Nachweis — hält sie, bis jemand antworten kann. Bis
// 1950 war genau dieses `none` das Ende der Kette: kein Spiegel, nichts
// gehalten, niemand gefragt, keine Spur auf keiner Seite (**P16**, **P17**).
//
// Dazu die Auskunft an die EINLADENDE (`group-invite-status.ts`): zugestellt,
// noch unterwegs, nicht angekommen — und nichts darüber, was die Gegenseite
// tut oder warum es bei ihr nicht ging (**P9**).
//
// Läuft als:  npx tsx tests/group-invite-delivery.smoke.mjs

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
const buehne = (cond, msg) => { if (!cond) { console.error("BÜHNE STEHT NICHT:", msg); process.exit(1); } };

const gruppen = await import("../src/app/lib/menschen-group-members.ts");
const chats = await import("../src/app/lib/chats.ts");
const raeume = await import("../src/app/lib/room-id.ts");
const anker = await import("../src/app/lib/group-founder-binding.ts");
const entfernt = await import("../src/app/lib/group-removal.ts");
const aufnahme = await import("../src/app/lib/group-guardian-admission.ts");
const { parkGroupInvitation, drainHeldGroupInvitations, admitIfInvitedByGuardian } = await import("../src/app/lib/group-invitation-apply.ts");
const { createGroupWithCard } = await import("../src/app/lib/group-create-request.ts");
const helfer = await import("../src/app/lib/app-helpers.ts");
const { NO_NAME } = await import("../src/app/lib/shareable-name.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof } = await import("../src/app/lib/task-invitations.ts");
const { decideNotif } = await import("../src/app/lib/notif-gate.ts");
const { loadGuardianRelays } = await import("../src/app/lib/guardian-relay-outbox.ts");
const { followGroupMove, mayAnnounceGroupMove } = await import("../src/app/lib/group-move.ts");
const { groupFanoutServed, dispatchNameGated } = await import("../src/app/lib/group-fanout.ts");
const { deliver } = await import("../src/app/lib/delivery-pipeline.ts");
const ausgang = await import("../src/app/lib/group-event-pending.ts");
const stand = await import("../src/app/lib/group-invite-status.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

// ── Die beiden Absender-Stücke aus App.tsx schneiden ────────────────────────
//
// Über den echten Parser und nicht über Klammer-Zählen: die Datei ist voll
// Prosa in Klammern, und ein Zähler, der einmal an einem Kommentar abrutscht,
// schneidet still das Falsche heraus und misst danach etwas anderes als das
// Ausgelieferte.
const APP = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
function schneideCallback(name) {
  const quelle = ts.createSourceFile("App.tsx", APP, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TSX);
  let out = "";
  const geh = (n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText() === name && n.initializer
        && ts.isCallExpression(n.initializer) && n.initializer.expression.getText() === "useCallback") {
      out = n.initializer.arguments[0].getText();
    }
    ts.forEachChild(n, geh);
  };
  geh(quelle);
  return out;
}
function baue(quelle, bausteine) {
  const js = ts.transpileModule("(" + quelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.Preserve } })
    .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "");
  return new Function(...Object.keys(bausteine), "return " + js + ";")(...Object.values(bausteine));
}
const qDispatch = schneideCallback("dispatchGroupEvent");
const qAnnounce = schneideCallback("announceNewGroup");
buehne(qDispatch.length > 500, "dispatchGroupEvent konnte aus App.tsx geschnitten werden");
buehne(qAnnounce.length > 500, "announceNewGroup konnte aus App.tsx geschnitten werden");

// ── Die Welt: eine Einladende, zwei Eingeladene ─────────────────────────────
async function geraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name, keyType: "jwk" };
}
async function konto() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() };
}
const ARAS = await geraet("Aras");
const ARAS_KONTO = await konto();
const EMMA = await geraet("Emma");
const MIA = await geraet("Mia");
const FSK = (level, verified = level > 0) =>
  saveFsk({ level, verified, verifiedAt: verified ? "2026-01-01T00:00:00.000Z" : null, method: verified ? "self" : null });

// ── 1) Der Absender: anlegen und ankündigen ────────────────────────────────
const gesendet = [];
let erreichbar = new Set();
// 1758m: whether the member's app acknowledges timeline events — read off the
// line in the app. `false` is an app before 1758m (the door clears after sending).
let quittiert = false;
const manager = {
  connect() {},
  peerSupportsGroupTimelineAck: () => quittiert,
  async sendGroupEvent({ evt, perMemberRoomIds }) {
    gesendet.push({ evt, an: perMemberRoomIds.map((p) => p.deviceId) });
    return perMemberRoomIds.map((p) => ({ deviceId: p.deviceId, delivered: erreichbar.has(p.deviceId) }));
  },
};
const geweckt = [];
const absenderTeile = {
  manager, loadIdentity, ownIdentityForRoom, deliver, groupFanoutServed,
  dispatchNameGated, // 3005e: senderName per recipient
  addGroupEventPending: ausgang.addGroupEventPending,
  removeGroupEventPending: ausgang.removeGroupEventPending,
  groupEventKey: ausgang.groupEventKey,
  noteGroupInviteResult: stand.noteGroupInviteResult,
  sendDeliveryWake: (_w, t) => geweckt.push(t.deviceId),
  waker: () => ({}),
  buildGroupRecipients: helfer.buildGroupRecipients,
  ownShareableName: helfer.ownShareableName,
  ownShareableNameAs: helfer.ownShareableNameAs,
  // 3301 (H5c): the group is announced as the identity it knows (here the page).
  kreisIdentity: (await import("../src/app/lib/identities/kreis-identity.ts")).kreisIdentity,
  refreshOwnFounderProof: gruppen.refreshOwnFounderProof,
  loadGroupMembers: gruppen.loadGroupMembers,
  groupWireMeta: gruppen.groupWireMeta,
  buildGroupMoveProof: anker.buildGroupMoveProof,
  i18n: { t: (k) => k },
  identity: null,
};
const dispatchGroupEvent = baue(qDispatch, absenderTeile);
const announceNewGroup = baue(qAnnounce, { ...absenderTeile, dispatchGroupEvent });

async function ladeEin({ online, mitQuittung = false }) {
  quittiert = mitQuittung;
  store.clear();
  store.set("aregoland_identity", JSON.stringify(ARAS));
  store.set("aregoland_account_key", JSON.stringify(ARAS_KONTO));
  FSK(18);
  gesendet.length = 0; geweckt.length = 0;
  erreichbar = new Set(online);
  const meta = await createGroupWithCard({
    name: "Familie",
    owner: { deviceId: ARAS.deviceId, displayName: "Aras", role: "owner" },
    members: [
      { deviceId: EMMA.deviceId, displayName: "Emma", role: "member" },
      { deviceId: MIA.deviceId, displayName: "Mia", role: "member" },
    ],
  });
  const zusage = await announceNewGroup(meta.id);
  // 4348: the outbox lies in the travelling pot — the lines that hold an entry, from it.
  const wartend = ausgang.listGroupEventPendingRooms();
  // 1758m: the door sends per member — one packet per recipient, the same event.
  const an = gesendet.flatMap((g) => g.an);
  const wire = gesendet[0] ? { evt: gesendet[0].evt, an } : undefined;
  return { meta, zusage, wire, pakete: gesendet.map((g) => g.evt), geweckt: [...geweckt], wartend, speicher: new Map(store) };
}

const online = await ladeEin({ online: [EMMA.deviceId, MIA.deviceId] });
ok(raeume.isBoundGroupId(online.meta.id), "1a die Gruppe entsteht mit einer konto-gebundenen Kennung");
ok(online.wire?.evt?.action === "group_announce" && online.wire.an.length === 2,
  "1b die Einladung geht an BEIDE Mitglieder hinaus — sie bleibt nicht liegen");
ok(online.wire?.evt?.members?.length === 3 && !!online.wire?.evt?.groupMeta?.founderProof,
  "1c …mit voller Mitglieder-Liste und dem Gründer-Nachweis, also bootstrap-fähig");
ok(online.zusage === true && online.wartend.length === 0,
  "1d beide erreichbar, Apps vor 1758m: jeder versorgt, die Tuer hat nach dem Senden ausgetragen — nichts wartet");
const mitQ = await ladeEin({ online: [EMMA.deviceId, MIA.deviceId], mitQuittung: true });
ok(mitQ.zusage === true && mitQ.wartend.length === 2 && mitQ.pakete.every((e) => typeof e._ob === "string"),
  "1d2 1758m: beide erreichbar und quittierend — jeder versorgt, die Eintraege WARTEN auf die Quittung, jedes Paket traegt seine Kennung");

const offline = await ladeEin({ online: [] });
ok(offline.zusage === true, "1e niemand erreichbar: trotzdem jeder versorgt — die Outbox ist das Netz");
ok(offline.wartend.length === 2 && offline.geweckt.length === 2,
  "1f …je Mitglied ein Eintrag in der Warteschlange und ein inhaltsfreier Weck-Ruf");

// ── 2) Der Empfänger: dasselbe Paket, jede Gestalt eines Kontos ────────────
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
buehne(empfangsQuelle.length > 1000, "der Empfangs-Weg konnte aus dem Hook geschnitten werden");
const toasts = [];
const empfange = baue(empfangsQuelle, {
  ...gruppen, ...chats, ...raeume, ...anker, ...entfernt, ...aufnahme,
  parkGroupInvitation, admitIfInvitedByGuardian, loadIdentity, ownIdentityForRoom,
  getPeerIdFromRoomId: helfer.getPeerIdFromRoomId,
  resolveGroupSenderName: helfer.resolveGroupSenderName,
  ownShareableName: helfer.ownShareableName,
  ownShareableNameAs: helfer.ownShareableNameAs,
  // 1758m: the handler answers with a receipt verdict (1844) — its reasons live in `receipt-verdict.ts`.
  ...(await import("../src/app/lib/receipt-verdict.ts")),
  NO_NAME, isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof,
  // 3509s: the invitation records whether a contact brought the group here.
  isUnknownSender: (await import("../src/app/lib/menschen-unknown.ts")).isUnknownSender,
  decideNotif, followGroupMove, mayAnnounceGroupMove,
  // 2038: der Ablehnungs-Zweig fragt nach der Uhr, nach einer vorhandenen Zeile
  // und merkt sich das Ergebnis — alle drei gehoeren in den Geltungsbereich.
  hasLocalRowFor: helfer.hasLocalRowFor,
  ...(await import("../src/app/lib/group-invite-uncheckable.ts")),
  ...(await import("../src/app/lib/diagnostics.ts")),
  // 2820a: the handler stamps receipts with the device clock (`clockStamp`).
  ...(await import("../src/app/lib/clock-format.ts")),
  // 2950s: the receiver checks a group picture and name from the wire.
  ...(await import("../src/app/lib/group-avatar.ts")),
  // 3382ap: the receiver takes the owner's areas state riding on the group meta.
  ...(await import("../src/app/lib/group-area-gate.ts")),
  // 5192: a group new here asks its members for what it holds.
  ...(await import("../src/app/lib/group-catch-up.ts")),
  // 2950e: a group I was taken out of asks the admission question again.
  ...(await import("../src/app/lib/group-membership-ended.ts")),
  // 2943: the "added you" toast text comes from i18n.t (groupProfile.addedYouToast).
  i18n: { t: (k) => k },
  setToast: () => {}, setChatListVersion: () => {},
  // 0.1.78: the invitation path asks whether I was taken out (toast on return).
  groupMembershipEnded: (await import("../src/app/lib/group-membership-ended.ts")).groupMembershipEnded,
  showAppToast: (t) => toasts.push(t), i18n: { t: (k) => k },
});
buehne(typeof empfange === "function", "…und gebaut werden");

const paket = online.wire.evt;
const GRUPPE = online.meta.id;
const raum = `${EMMA.deviceId}:${ARAS.deviceId}`;
const daGruppe = () => gruppen.loadGroupMeta(GRUPPE) !== null
  || gruppen.loadGroupMembers(GRUPPE).length > 0
  || chats.loadPersistedChats().some((c) => c.id === GRUPPE);

/** Emmas Gerät in einer bestimmten Gestalt, dann die Einladung darauf. */
async function alsEmma({ child = false, guardians = [], confirmed = true, level = 18, verified = level > 0 } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    ...EMMA, ...(child ? { is_child: true } : {}), guardians, guardian_confirmed: confirmed,
  }));
  FSK(level, verified);
  await empfange(raum, JSON.parse(JSON.stringify(paket)));
  // Fixed wait on purpose: absence checks (no group, nobody asked) — nothing may arrive in this window.
  // The presence results need no wait: `empfange` resolves after they are written (2585, measured).
  await new Promise((r) => setTimeout(r, 30));
  return {
    urteil: aufnahme.groupAdmission(),
    gruppe: daGruppe(),
    gehalten: aufnahme.heldGroupInvitation(GRUPPE),
    gefragt: loadGuardianRelays().some((i) => i.payload?.t === "group_join_request" && i.payload?.group_id === GRUPPE),
  };
}

{
  const r = await alsEmma({ level: 18 });
  ok(r.urteil === "self" && r.gruppe && !r.gehalten,
    "2a wer selbst entscheidet: die Gruppe steht sofort da");
}
{
  const r = await alsEmma({ child: true, guardians: [ARAS.deviceId], level: 6 });
  ok(r.urteil === "guardian" && !r.gruppe && r.gehalten && r.gefragt,
    "2b Kind unter 12 mit bestätigtem Verwalter: gehalten, und er wird gefragt");
}
// Die drei Gestalten von `none` — und keine davon lässt die Einladung fallen.
{
  const r = await alsEmma({ child: true, guardians: [], level: 6 });
  ok(r.urteil === "none" && !r.gruppe && !r.gefragt, "2c Kind ohne Verwalter: keine Gruppe, niemand ins Leere gefragt");
  ok(r.gehalten?.fromInvitation === true && r.gehalten?.guardianAsked !== true,
    "2d …aber gehalten und als ungefragt vermerkt (1950 — vorher fiel sie hier weg)");
}
{
  const r = await alsEmma({ child: true, guardians: [ARAS.deviceId], confirmed: false, level: 6 });
  ok(r.urteil === "none" && !r.gruppe && !r.gefragt && r.gehalten,
    "2e Kind mit UNbestätigtem Verwalter: gehalten, sein Ja zählt ja noch nicht (1346)");
}
{
  const r = await alsEmma({ level: 0, verified: false });
  ok(r.urteil === "none" && !r.gruppe && !r.gefragt && r.gehalten,
    "2f Konto ohne jeden Nachweis: gehalten hinter der Mauer aus 441i");
}

// ── 3) Und was daraus wird, sobald jemand antworten kann ───────────────────
{
  await alsEmma({ level: 0, verified: false });
  buehne(aufnahme.heldGroupInvitation(GRUPPE) !== null, "Bühne: die Einladung liegt hinter der Mauer");
  FSK(16);
  const applied = await drainHeldGroupInvitations({ deviceId: EMMA.deviceId, displayName: "Emma" });
  ok(applied.length === 1 && daGruppe() && !aufnahme.heldGroupInvitation(GRUPPE),
    "3a der Mensch geht durch eine Tür: die gehaltene Einladung wird die Gruppe und ist verbraucht");
}
{
  await alsEmma({ child: true, guardians: [], level: 6 });
  store.set("aregoland_identity", JSON.stringify({ ...EMMA, is_child: true, guardians: [ARAS.deviceId], guardian_confirmed: true }));
  await drainHeldGroupInvitations({ deviceId: EMMA.deviceId, displayName: "Emma" });
  ok(loadGuardianRelays().some((i) => i.payload?.t === "group_join_request" && i.payload?.group_id === GRUPPE),
    "3b ein Verwalter kommt dazu: er wird über die gehaltene Einladung gefragt");
  ok(!daGruppe(), "3c …und vor seinem Ja entsteht weiterhin nichts");
  ok(aufnahme.heldGroupInvitation(GRUPPE)?.guardianAsked === true,
    "3d …einmal gefragt bleibt gefragt — der nächste Start fragt nicht noch einmal");
}

// ── 4) Was die EINLADENDE erfährt ─────────────────────────────────────────
{
  store.clear();
  for (const [k, v] of online.speicher) store.set(k, v);
  ok(stand.groupInviteStatus(online.meta.id) === "arrived",
    "4a alle erreicht: „zugestellt“ — und `announceNewGroup` hat es selbst festgehalten");
}
{
  store.clear();
  for (const [k, v] of offline.speicher) store.set(k, v);
  const g = offline.meta.id;
  ok(stand.groupInviteStatus(g) === "on-the-way",
    "4b niemand erreicht, alles geparkt: „noch unterwegs“ — das ist kein Fehler");
  // 2038 (Support #130): Die Frist der Zeile `group-timeline` läuft ab — oder
  // ihr Deckel ist erreicht. Der Eintrag BLEIBT dann liegen (Absicht,
  // `circle-receipts.ts`), und der Lauf überspringt ihn von da an jedes Mal.
  // Bis 2038 las die Auskunft nur, OB etwas liegt: sie sagte weiter „noch
  // unterwegs, dein Gerät schickt sie weiter, bis sie da ist“ über eine
  // Sendung, die niemand mehr versuchte (**P16**).
  const altern = (bis) => {
    for (const room of offline.wartend) {
      const q = ausgang.loadGroupEventPending(room);
      for (const e of q) if (e.evt?.groupId === g && e.evt?.action === "group_announce") {
        e._receipt = { ...(e._receipt ?? {}), triesUntil: bis };
      }
      ausgang.writeGroupEventPending(room, q);
    }
  };
  const nochLaufend = offline.wartend.every((room) =>
    ausgang.loadGroupEventPending(room).every((e) => typeof e._receipt?.triesUntil === "number"));
  buehne(nochLaufend, "Bühne: jeder geparkte Eintrag trägt seine Frist (`stampReceipt`)");
  altern(Date.now() - 1);
  ok(stand.groupInviteStatus(g) === "stopped",
    "4b2 die Frist ist abgelaufen: „nicht angekommen, wird nicht mehr versucht“ — kein „unterwegs“ mehr (**P16**)");
  ok(ausgang.pendingGroupEventState(g, "group_announce") === "stopped"
    && offline.wartend.every((room) => ausgang.loadGroupEventPending(room).length > 0),
    "4b3 …und der Eintrag bleibt dabei liegen: es endet das Versuchen, nicht die Sendung");
  altern(Date.now() + 60_000);
  ok(stand.groupInviteStatus(g) === "on-the-way",
    "4b4 …eine Frist, die noch läuft, sagt weiter „unterwegs“ — der Zustand hängt an der Frist, nicht am Datum des Laufs");
  // 4219 (0.1.68 „Nicht mehr senden"): die hängende Einladung aufgeben —
  // solange sie noch versucht wird, nimmt der Knopf nichts; danach nur sie.
  const { giveUpGroupInvite } = await import("../src/app/lib/sending-resend.ts");
  ok(giveUpGroupInvite(g) === 0 && stand.groupInviteStatus(g) === "on-the-way",
    "4b5 …„Nicht mehr senden“ nimmt nichts, solange die Einladung noch versucht wird");
  altern(Date.now() - 1);
  const aufgegeben = giveUpGroupInvite(g);
  ok(aufgegeben === offline.wartend.length && stand.groupInviteStatus(g) === "arrived"
    && ausgang.pendingGroupEventState(g, "group_announce") === "none",
    `4b6 …nach dem Ende der Frist geht genau die Einladung an die, die sie nicht bekamen — die Zeile ist weg (${aufgegeben})`);
  for (const room of offline.wartend) ausgang.removeGroupEventPending(room, `announce:${g}`);
  ok(stand.groupInviteStatus(g) === "arrived",
    "4c der Flush leert die Warteschlange: die Auskunft wechselt von allein mit");
  stand.noteGroupInviteResult(g, false);
  ok(stand.groupInviteStatus(g) === "lost",
    "4d ein Empfänger weder zugestellt noch gemerkt: „nicht angekommen“ — im Zweifel der unfreiere Stand");
  ok(stand.groupInviteStatus("group-nie-von-hier") === null,
    "4e eine Gruppe, in die ich selbst eingeladen wurde: gar keine Auskunft, es gibt nichts zu sagen");
}
// Die P9-Grenze, aus der Quelle: die Auskunft kennt kein Mitglied und keinen
// Grund der Gegenseite. Sie kann es gar nicht — sie liest nur die eigene
// Warteschlange und das eigene Versand-Ergebnis.
{
  const quelle = readFileSync(new URL("../src/app/lib/group-invite-status.ts", import.meta.url), "utf8")
    .replace(/\/\*\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  ok(!/deviceId|member|Member|contact|Contact/.test(quelle),
    "4f die Auskunft nennt kein einzelnes Mitglied — je Gruppe ein Zustand, nicht je Mensch (**P9**)");
  ok(!/online|offline|reason|Grund|delivered/.test(quelle),
    "4g …und keinen Grund, der bei der Gegenseite läge");
}

// Wo es steht (1950w): gemessen stand die Zeile in der Gruppen-Karte, und die
// ist zugeklappt — nach dem Toast sah der Mensch nichts mehr (1950u). Sie
// gehört in den stehenden Bereich über der Liste, und NUR dorthin (**A22**).
// Aus der Quelle gelesen, weil der Kreis ohne Browser nicht läuft.
{
  const kreis = readFileSync(new URL("../src/app/components/KreisScreen.tsx", import.meta.url), "utf8");
  const code = kreis.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const liste = code.indexOf("allGroups.length > 0 ?");
  const karte = code.indexOf("function GroupCard(");
  buehne(liste > 0 && karte > liste, "Bühne: Gruppen-Liste und Gruppen-Karte stehen im Kreis");
  const vorne = code.slice(0, liste);
  const zeile = vorne.lastIndexOf("groupInviteStatus(chat.id)");
  ok(zeile > 0 && vorne.lastIndexOf("<LiveRegion", zeile) > vorne.lastIndexOf("</LiveRegion>", zeile),
    "4h der Stand steht im stehenden Bereich ÜBER der Gruppen-Liste — sichtbar ohne Aufklappen");
  // 4219 (Aras 4219j, 0.1.68): „unterwegs" hat keine Zeile mehr — sie kommt erst, wenn etwas nicht ankam.
  ok(/kreis\.inviteLost/.test(vorne) && /kreis\.inviteStopped/.test(vorne) && !/kreis\.inviteOnTheWay\b/.test(vorne),
    "4i …mit den beiden Zuständen, in denen etwas nicht ankam, „nicht mehr versucht“ UND „nicht rausgegangen“ — „unterwegs“ steht nicht da (4219)");
  const rest = code.slice(liste);
  ok(!/inviteStatus|groupInviteStatus|kreis\.inviteLost\b|kreis\.inviteOnTheWay\b|kreis\.inviteStopped\b/.test(rest),
    "4j …und nicht noch einmal in der Liste oder in der Karte (**A22**)");
  // 2038: Jeder Zustand, den die Auskunft kennt, hat seinen Satz — sonst stünde
  // für einen von ihnen die Zeile eines anderen da (**P14**).
  const texte = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8")).kreis;
  ok(typeof texte.inviteStopped === "string" && texte.inviteStopped.length > 0
    && typeof texte.inviteStoppedToast === "string" && texte.inviteStoppedToast.length > 0,
    "4k …und der neue Zustand hat seinen eigenen Satz, stehend wie im Toast");
  ok(!/unterwegs|weiter, bis sie da ist/.test(texte.inviteStopped),
    "4l …der nicht mehr „unterwegs“ sagt — genau das war die unwahre Aussage (**P16**)");
  // 2038: Und der automatische Nachlauf greift ihn NICHT auf. Ein erneutes
  // Ankündigen ersetzte den Eintrag samt frischer Frist — die Frist liefe nie
  // ab, und dieser Zustand gäbe es nie wieder.
  {
    const appSrc = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
    const ab = appSrc.indexOf("const retryLostGroupInvites");
    // 2038s: NUR der automatische Nachlauf, nicht alles bis zum naechsten
    // Baustein — seit der Knopf daneben steht, laege der in demselben Fenster
    // und das Fenster maesse den Falschen.
    const bis = appSrc.indexOf("}, [announceNewGroup]);", ab);
    buehne(ab > 0 && bis > ab, "Bühne: der Nachlauf der nicht rausgegangenen Einladungen steht in App.tsx");
    ok(!/"stopped"/.test(appSrc.slice(ab, bis)),
      "4m der Nachlauf beim Start holt nur `lost` — ein beendetes Versuchen wird nicht heimlich verlängert");
    // 2038s: …und der Knopf ist ein ANDERER Weg, nicht derselbe mit einem Schalter.
    const knopf = appSrc.indexOf("const retryGroupInvite");
    ok(knopf > 0 && knopf > bis,
      "4n der Knopf-Weg steht daneben und nicht im Nachlauf — automatisch und von Hand lernen sich keine Gewohnheiten ab");
  }
}

// ── 5) Der mitgereiste Text landet nicht auf dem Schirm eines Kindes ──────
//
// Der Einladungs-Weg bindet den Absender an seine Leitung und fragt sonst
// NICHTS — kein Kontakt, keine Verwalter-Freigabe. Gruppen-Name und
// Absender-Name sind damit frei wählbarer Fremd-Text. Beim Verwalter ist er
// mediiert; auf dem Schirm eines Kind-Kontos auf 0/6 hat er nichts zu suchen
// (**R1**). Aus der Quelle gelesen, weil der Kreis ohne Browser nicht läuft.
{
  const kreis = readFileSync(new URL("../src/app/components/KreisScreen.tsx", import.meta.url), "utf8");
  const ab = kreis.indexOf("snapshot.heldInvitations.map(");
  const bis = kreis.indexOf("Selbst-erstellte Gruppen", ab);
  const zweig = ab > 0 && bis > ab ? kreis.slice(ab, bis) : "";
  buehne(zweig.length > 200, "Bühne: der Zweig der wartenden Einladungen steht im Kreis");
  ok(/snapshot\.childLocked \? \(/.test(zweig),
    "5a ein Kind-Konto auf 0/6 bekommt den neutralen Satz statt des fremden Textes");
  ok(/childLocked \? "" : resolveGroupSenderName\(/.test(zweig),
    "5b …der Absender-Name wird für es gar nicht erst aufgelöst");
  ok(/childLocked: isChildLocked\(\)/.test(kreis),
    "5c …und die Frage kommt aus `isChildLocked`, nicht aus einer nachgebauten Stufen-Abfrage");
  const trotzdem = zweig.slice(zweig.indexOf("snapshot.childLocked"));
  ok(/\{reason\}/.test(trotzdem),
    "5d …dass etwas WARTET, steht ihm trotzdem da — dafür braucht es den fremden Text nicht (**P16**)");
}

// ── 6) Wegräumen — und es muss HALTEN ─────────────────────────────────────
//
// Eine Einladung, die niemand beantworten kann, steht ohne Frist (1950o). Es
// muss darum einen Weg geben, sie wegzuräumen — und der Weg ist nur einer,
// wenn die Zeile danach nicht beim nächsten Paket wieder dasteht (**P16**).
// Genau das ist die Stelle, an der es schiefgeht: der Bootstrap der ersten
// Gruppen-NACHRICHT parkt dieselbe Gruppe erneut, und das Paket kommt wieder,
// bis es abgelegt ist.
{
  await alsEmma({ child: true, guardians: [], level: 6 });
  buehne(aufnahme.heldGroupInvitation(GRUPPE) !== null, "Bühne: die Einladung wartet, niemand kann antworten");

  ok(aufnahme.dismissGroupInvitation(GRUPPE) === true, "6a weggeräumt");
  ok(aufnahme.heldGroupInvitation(GRUPPE) === null, "6b …die Zeile ist weg");
  ok(aufnahme.isGroupInvitationDismissed(GRUPPE) === true, "6c …und das Gerät weiß es");

  // Der Weg, an dem es sonst zurückkäme: jemand REDET in der Gruppe. Genau der
  // Aufruf, den `onGroupMessage` macht — `fromInvitation: false`.
  parkGroupInvitation({
    groupId: GRUPPE, name: "Familie", members: paket.members,
    founderProof: paket.groupMeta?.founderProof, senderDeviceId: ARAS.deviceId,
    fromInvitation: false, heldAt: Date.now(),
  }, { me: EMMA.deviceId, inviterName: "Aras" });
  ok(aufnahme.heldGroupInvitation(GRUPPE) === null,
    "6d eine Gruppen-NACHRICHT bringt sie nicht zurück — sonst wäre das Wegräumen keins");

  // Und der Weg, an dem sie zurückkommen DARF: jemand lädt wirklich neu ein.
  await empfange(raum, JSON.parse(JSON.stringify(paket)));
  // Not what 6e rests on: `empfange` resolves after the invitation is held (2585, green with no wait).
  await new Promise((r) => setTimeout(r, 30));
  ok(aufnahme.heldGroupInvitation(GRUPPE) !== null,
    "6e eine echte neue Einladung bringt sie zurück — sonst wäre daraus eine stille Dauersperre geworden");
  ok(aufnahme.isGroupInvitationDismissed(GRUPPE) === false, "6f …und der Vermerk ist damit aufgehoben");
}
// Nimmt der Speicher den Vermerk nicht an, bleibt ALLES stehen. Andersherum
// verschwände die Zeile jetzt und käme beim nächsten Paket wieder — ein „weg",
// das nicht hält, ist schlimmer als gar keiner (**P16**).
{
  await alsEmma({ child: true, guardians: [], level: 6 });
  const echt = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => { throw new Error("quota"); };
  let ergebnis;
  try { ergebnis = aufnahme.dismissGroupInvitation(GRUPPE); } finally { globalThis.localStorage.setItem = echt; }
  ok(ergebnis === false, "6g voller Speicher: das Wegräumen meldet sich als nicht gelungen");
  ok(aufnahme.heldGroupInvitation(GRUPPE) !== null, "6h …und die Einladung steht noch da");
}
// Es verlässt kein Signal das Gerät. Aus der Quelle: die Funktion schreibt in
// einen Speicher und sonst nichts — kein Versand, kein Weck-Ruf, keine Bitte.
// Der Einladende hat erfahren, dass seine Einladung ankam, und erfährt nie mehr
// (**P9**).
{
  const quelle = readFileSync(new URL("../src/app/lib/group-guardian-admission.ts", import.meta.url), "utf8")
    .replace(/\/\*\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const ab = quelle.indexOf("export function dismissGroupInvitation");
  const koerper = quelle.slice(ab, quelle.indexOf("export function", ab + 10));
  buehne(koerper.length > 80, "Bühne: `dismissGroupInvitation` steht in der Quelle");
  ok(!/send|Send|enqueue|relay|Relay|request|fetch|manager|wake/.test(koerper),
    "6i das Wegräumen sendet nichts — es schreibt in den eigenen Speicher und sonst nichts");
  ok(!/markTombstone|syncRemove|syncUpsert/.test(koerper),
    "6j …und es benutzt NICHT die reisende Lösch-Notiz: die entfernte die Gruppe auf meinen anderen Geräten, wo längst ein Ja liegen kann");
}
// Und der Weg, den 6d nachstellt, ist wirklich der Weg des Empfängers: die
// Nachricht parkt mit `fromInvitation: false`, die Einladung mit `true`.
{
  const hook = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const nachricht = hook.slice(hook.indexOf("manager.onGroupMessage("), hook.indexOf("manager.onGroupEvent("));
  ok(/parkGroupInvitation\(\{[\s\S]*?fromInvitation: false/.test(nachricht),
    "6k der Nachrichten-Weg parkt als `fromInvitation: false`");
  ok(/parkGroupInvitation\(\{[\s\S]*?fromInvitation: true/.test(empfangsQuelle),
    "6l der Einladungs-Weg als `true` — an diesem einen Feld hängt der Unterschied");
}

// 0.1.78: taken out, then taken back in. The one taken back in hears of it
// through this invitation (`deliverGroupEvent` sends `member_added` only to the
// others) — so the toast hangs here, and fires once.
{
  await alsEmma({ level: 18 });
  const { endMyGroupMembership, groupMembershipEnded } = await import("../src/app/lib/group-membership-ended.ts");
  endMyGroupMembership(GRUPPE, EMMA.deviceId);
  ok(groupMembershipEnded(GRUPPE, EMMA.deviceId), "7a Emma ist herausgenommen");
  toasts.length = 0;
  await empfange(raum, JSON.parse(JSON.stringify(paket)));
  ok(!groupMembershipEnded(GRUPPE, EMMA.deviceId) && toasts.length === 1 && toasts[0]?.text === "kreis.membershipBack",
    `7b die Einladung nimmt sie wieder auf — genau ein „wieder Mitglied" (${JSON.stringify(toasts)})`);
  await empfange(raum, JSON.parse(JSON.stringify(paket)));
  ok(toasts.length === 1, "7c eine zweite Einladung bei Mitgliedschaft — kein zweiter Hinweis");
}

console.log(`\ngroup-invite-delivery.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
