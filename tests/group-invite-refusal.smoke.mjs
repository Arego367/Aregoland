// Wann lehnt das Gerät des EINGELADENEN eine Einladung ab — und ist das je
// EHRLICH erreichbar? (Deckblatt 2038, Support #130)
//
// DIE FRAGE. Im Empfangs-Weg (`use-p2p-handlers.ts`, Zweig `group_announce`)
// gibt es zwei Ausgänge, an denen NICHTS entsteht und NICHTS zu sehen ist:
// `verdict.kind === 'reject'` (gebundene Kennung, Nachweis geht nicht auf) und
// `verdict.kind !== 'accept' && !senderIsOwner` (der Absender ist nicht als
// berechtigt zu zeigen). Beide antworten `not-yet`: der Absender bekommt keine
// Quittung, der Eingeladene sieht nie etwas. Bevor irgendwer dafür einen Schirm
// baut, muss gemessen sein, ob zwei ehrliche Menschen da überhaupt hineinlaufen
// können (**A17**) — geraten wird hier nichts.
//
// WAS DER LAUF FESTHÄLT:
//  - A1  Gründerin ohne Konto-Schlüssel → gar keine gebundene Kennung, die
//        Einladung kommt als alte Sorte an. KEIN Weg in `reject`.
//  - A2  Die Uhr der Absenderin geht mehr als `FUTURE_TOLERANCE_MS` vor → der
//        Nachweis steht in der Zukunft des Empfängers und fällt durch. EHRLICH
//        ERREICHBAR, beide Seiten still. Gegenprobe: ein kleiner Versatz geht
//        glatt durch, also misst die Bühne die Uhr und nicht sich selbst.
//  - A3  Ehrlicher Schlüsselwechsel → kommt durch, der mitgereiste Beleg trägt
//        ihn; ohne Beleg fällt er. Beides im EIGENEN Prozess, siehe unten.
//  - A4  Der Stempel aus A2 blieb dauerhaft stehen: die Gruppe kam auch beim
//        zweiten Anlauf nicht an, und auch nicht, nachdem die Uhr wieder
//        stimmte. Seit 2038 unterschreibt `refreshOwnFounderProof` neu, sobald
//        der eigene Stempel in der eigenen Zukunft liegt — und dann genau
//        einmal, nicht bei jedem Ankündigen (Gegenprobe A4c).
//  - B   Der zweite Ausgang liegt HINTER dem `reject`-Rückgabewert, kann also
//        nur bei `unbound` greifen — und dort trägt die mitgereiste Liste den
//        Absender als `owner`. Auch ein fehlender Kontakt hält nichts auf.
//        KEIN ehrlicher Weg gefunden.
//
// ZWEI PROZESSE, UND DAS IST KEIN LUXUS. `account-key-lineage.ts` hält die
// gelernten Ablösungen in modul-weiten Karten. Laufen Absenderin und Empfänger
// im selben Prozess, kennt der Empfänger die Ablösung, bevor das Paket ankommt
// — gemessen: die Gegenprobe „ohne Beleg" ging dann ebenfalls durch und maß das
// Gedächtnis des Prozesses statt des Belegs. Darum `group-invite-refusal-receiver.mjs`.
//
// Läuft als:  npx tsx tests/group-invite-refusal.smoke.mjs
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
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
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
const { parkGroupInvitation } = await import("../src/app/lib/group-invitation-apply.ts");
const { createGroupWithCard } = await import("../src/app/lib/group-create-request.ts");
const helfer = await import("../src/app/lib/app-helpers.ts");
const { NO_NAME } = await import("../src/app/lib/shareable-name.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof } = await import("../src/app/lib/task-invitations.ts");
const { decideNotif } = await import("../src/app/lib/notif-gate.ts");
const { followGroupMove, mayAnnounceGroupMove } = await import("../src/app/lib/group-move.ts");
const { groupFanoutServed } = await import("../src/app/lib/group-fanout.ts");
const { deliver } = await import("../src/app/lib/delivery-pipeline.ts");
const ausgang = await import("../src/app/lib/group-event-pending.ts");
const stand = await import("../src/app/lib/group-invite-status.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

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
buehne(qDispatch.length > 500 && qAnnounce.length > 500, "beide Absender-Stuecke aus App.tsx geschnitten");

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
const FSK = (level, verified = level > 0) =>
  saveFsk({ level, verified, verifiedAt: verified ? "2026-01-01T00:00:00.000Z" : null, method: verified ? "self" : null });

const gesendet = [];
let erreichbar = new Set();
const manager = {
  connect() {},
  peerSupportsGroupTimelineAck: () => false,
  async sendGroupEvent({ evt, perMemberRoomIds }) {
    gesendet.push({ evt, an: perMemberRoomIds.map((p) => p.deviceId) });
    return perMemberRoomIds.map((p) => ({ deviceId: p.deviceId, delivered: erreichbar.has(p.deviceId) }));
  },
};
const absenderTeile = {
  manager, loadIdentity, deliver, groupFanoutServed,
  addGroupEventPending: ausgang.addGroupEventPending,
  removeGroupEventPending: ausgang.removeGroupEventPending,
  groupEventKey: ausgang.groupEventKey,
  noteGroupInviteResult: stand.noteGroupInviteResult,
  sendDeliveryWake: () => {},
  waker: () => ({}),
  buildGroupRecipients: helfer.buildGroupRecipients,
  ownShareableName: helfer.ownShareableName,
  refreshOwnFounderProof: gruppen.refreshOwnFounderProof,
  loadGroupMembers: gruppen.loadGroupMembers,
  groupWireMeta: gruppen.groupWireMeta,
  buildGroupMoveProof: anker.buildGroupMoveProof,
  i18n: { t: (k) => k },
  identity: null,
};
const dispatchGroupEvent = baue(qDispatch, absenderTeile);
const announceNewGroup = baue(qAnnounce, { ...absenderTeile, dispatchGroupEvent });

function schneideEmpfangsWeg() {
  const quelle = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const marke = "manager.onGroupEvent(";
  const start = quelle.indexOf(marke);
  let tiefe = 0;
  for (let i = start + marke.length - 1; i < quelle.length; i++) {
    const c = quelle[i];
    if (c === "(") tiefe++;
    else if (c === ")" && --tiefe === 0) return quelle.slice(start + marke.length, i);
  }
  return "";
}
const empfangsQuelle = schneideEmpfangsWeg();
buehne(empfangsQuelle.length > 1000, "Empfangs-Weg geschnitten");
const empfange = baue(empfangsQuelle, {
  ...gruppen, ...chats, ...raeume, ...anker, ...entfernt, ...aufnahme,
  parkGroupInvitation, loadIdentity,
  getPeerIdFromRoomId: helfer.getPeerIdFromRoomId,
  resolveGroupSenderName: helfer.resolveGroupSenderName,
  ownShareableName: helfer.ownShareableName,
  ...(await import("../src/app/lib/receipt-verdict.ts")),
  NO_NAME, isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof,
  decideNotif, followGroupMove, mayAnnounceGroupMove,
  // 2038: der Ablehnungs-Zweig fragt nach der Uhr, nach einer vorhandenen Zeile
  // und merkt sich das Ergebnis — alle drei gehoeren in den Geltungsbereich.
  hasLocalRowFor: helfer.hasLocalRowFor,
  ...(await import("../src/app/lib/group-invite-uncheckable.ts")),
  ...(await import("../src/app/lib/diagnostics.ts")),
  // 2820a: the handler stamps receipts with the device clock (`clockStamp`).
  ...(await import("../src/app/lib/clock-format.ts")),
  setToast: () => {}, setChatListVersion: () => {},
});

/** Aras legt an und kuendigt an; zurueck kommt das Paket, das ueber die Leitung ging. */
async function alsAras({ kontoSchluessel = ARAS_KONTO } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify(ARAS));
  if (kontoSchluessel) store.set("aregoland_account_key", JSON.stringify(kontoSchluessel));
  FSK(18);
  gesendet.length = 0;
  erreichbar = new Set([EMMA.deviceId]);
  const meta = await createGroupWithCard({
    name: "Familie",
    owner: { deviceId: ARAS.deviceId, displayName: "Aras", role: "owner" },
    members: [{ deviceId: EMMA.deviceId, displayName: "Emma", role: "member" }],
  });
  await announceNewGroup(meta.id);
  return { meta, paket: gesendet[0]?.evt, speicher: new Map(store) };
}

/** Emma empfaengt genau dieses Paket — im SELBEN Prozess (fuer alles ohne Abloese-Frage). */
async function alsEmma(paket, gruppenId, { kontakt = true } = {}) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify(EMMA));
  FSK(18);
  if (kontakt) store.set("aregoland_contacts", JSON.stringify([{ deviceId: ARAS.deviceId, displayName: "Aras" }]));
  const urteil = await empfange(`${EMMA.deviceId}:${ARAS.deviceId}`, JSON.parse(JSON.stringify(paket)));
  // Fixed wait on purpose: absence checks (a refused group must not appear) — nothing may arrive in this window.
  // The presence results need no wait: `empfange` resolves after they are written (2585, measured).
  await new Promise((r) => setTimeout(r, 30));
  return {
    urteil,
    gruppe: gruppen.loadGroupMeta(gruppenId) !== null
      || gruppen.loadGroupMembers(gruppenId).length > 0
      || chats.loadPersistedChats().some((c) => c.id === gruppenId),
    gehalten: aufnahme.heldGroupInvitation(gruppenId),
  };
}

// Emma in einem EIGENEN Prozess. Noetig ueberall dort, wo das modul-weite
// Abloese-Gedaechtnis (`account-key-lineage.ts`) das Ergebnis verfaelschen
// wuerde. Gelesen werden ZWEI Werte aus der Antwort — `ranDurch` kann nicht
// leer sein, sonst saehe ein abgestuerzter Lauf aus wie ein stiller.
const { execFileSync } = await import("node:child_process");
const { writeFileSync, mkdtempSync } = await import("node:fs");
const { join } = await import("node:path");
const scratch = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "kz2038-"));
const WURZEL = new URL("..", import.meta.url).pathname;
function emmaImEigenenProzess(paket, gruppenId, was, extra = {}) {
  const datei = join(scratch, was.replace(/\W+/g, "-") + ".json");
  writeFileSync(datei, JSON.stringify({ paket, gruppenId, emma: EMMA, absenderId: ARAS.deviceId, ...extra }));
  try {
    const roh = execFileSync("npx", ["tsx", "tests/group-invite-refusal-receiver.mjs", datei], {
      cwd: WURZEL, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    });
    const zeile = roh.trim().split("\n").filter((l) => l.startsWith("{")).pop();
    return zeile ? JSON.parse(zeile) : { ranDurch: false, filed: null, gruppe: null };
  } catch (e) {
    console.error("   (Empfangs-Prozess rot:", String(e.stderr ?? e).slice(0, 300), ")");
    return { ranDurch: false, filed: null, gruppe: null };
  }
}

console.log("\n== Buehne ==");
const gesund = await alsAras();
buehne(!!gesund.paket, "das Paket ging ueber die Leitung");
ok(raeume.isBoundGroupId(gesund.meta.id), "B1 die Gruppe hat eine konto-gebundene Kennung");
ok(!!gesund.paket.groupMeta?.founderProof, "B2 …und das Paket traegt den Gruender-Nachweis");
{
  const r = await alsEmma(gesund.paket, gesund.meta.id);
  ok(r.gruppe && r.urteil?.filed === "yes", "B3 gesund: bei Emma entsteht die Gruppe, und sie quittiert");
}

console.log("\n== A) Ausgang 1: verdict.kind === 'reject' ==");

// A1 — Gruenderin OHNE Konto-Schluessel.
{
  const ohne = await alsAras({ kontoSchluessel: null });
  const gebunden = raeume.isBoundGroupId(ohne.meta.id);
  const mitNachweis = !!ohne.paket?.groupMeta?.founderProof;
  console.log(`   A1  Kennung gebunden=${gebunden}  Nachweis am Paket=${mitNachweis}`);
  ok(gebunden === false || mitNachweis,
    "A1 ohne Konto-Schluessel entsteht KEINE gebundene Kennung (sonst ginge ein Paket ohne Nachweis hinaus)");
  if (!gebunden) {
    const r = await alsEmma(ohne.paket, ohne.meta.id);
    console.log(`   A1b alte Sorte -> bei Emma entsteht die Gruppe: ${r.gruppe}, Quittung: ${r.urteil?.filed}`);
    ok(r.gruppe, "A1b …und die alte Sorte kommt bei Emma an, statt still abgelehnt zu werden");
  }
}

// A2 — UHR. Gemessen wird der GANZE LAUF, nicht das Feld: ein von Hand
// gesetztes `issued_at` faellt durch die UNTERSCHRIFT (der Satz ist
// mitunterschrieben), nicht durch die Uhr. Die Gegenprobe ist ein KLEINER
// Versatz: geht der durch und der grosse nicht, war es die Uhr und nichts sonst.
console.log(`   A2  FUTURE_TOLERANCE_MS = ${anker.FUTURE_TOLERANCE_MS} ms (${anker.FUTURE_TOLERANCE_MS / 60000} min)`);
async function mitUhrVersatz(minuten) {
  const echt = Date.now;
  Date.now = () => echt() + minuten * 60000;
  let v;
  try { v = await alsAras(); } finally { Date.now = echt; }
  const r = await alsEmma(v.paket, v.meta.id);
  return { r, imPaket: !!v.paket?.groupMeta?.founderProof };
}
{
  const klein = await mitUhrVersatz(2);
  console.log(`   A2a Absender-Uhr  2 min vor -> Nachweis am Paket: ${klein.imPaket}, Gruppe bei Emma: ${klein.r.gruppe}, Quittung: ${klein.r.urteil?.filed}`);
  ok(klein.imPaket && klein.r.gruppe && klein.r.urteil?.filed === "yes",
    "A2a GEGENPROBE: ein kleiner Uhr-Versatz geht glatt durch — die Buehne misst die Uhr und nicht sich selbst");
  const gross = await mitUhrVersatz(10);
  console.log(`   A2b Absender-Uhr 10 min vor -> Nachweis am Paket: ${gross.imPaket}, Gruppe bei Emma: ${gross.r.gruppe}, gehalten: ${!!gross.r.gehalten}, Quittung: ${gross.r.urteil?.filed}`);
  ok(gross.imPaket, "A2b …der Absender merkt nichts: sein Paket traegt einen vollstaendigen Nachweis");
  ok(gross.r.gruppe === false && !gross.r.gehalten && gross.r.urteil?.filed === "not-yet",
    "A2c VORGEHENDE ABSENDER-UHR: Emma bekommt nichts, haelt nichts, quittiert nicht — beide Seiten still");
}

// A3 — SCHLUESSELWECHSEL ueber den echten Abloese-Weg. Beide Fassungen im
// eigenen Prozess: das Abloese-Gedaechtnis ist modul-weit und hier schon gefuellt.
{
  const { rotateAccountKeyForRemoval, getAccountKeyLineage } = await import("../src/app/lib/account-key.ts");
  store.clear();
  for (const [k, v] of gesund.speicher) store.set(k, v);
  const rec = await rotateAccountKeyForRemoval();
  const kette = getAccountKeyLineage();
  console.log(`   A3  Abloese gelaufen: ${!!rec}, Kette danach: ${kette.length}`);
  ok(!!rec && kette.length > 0, "A3 der echte Abloese-Weg laeuft und hinterlaesst einen Beleg");
  gesendet.length = 0;
  erreichbar = new Set([EMMA.deviceId]);
  await announceNewGroup(gesund.meta.id);
  const paketNachher = gesendet[0]?.evt;
  const p = paketNachher?.groupMeta?.founderProof;
  console.log(`   A3a nach der Abloese: Nachweis am Paket: ${!!p}, Kette am Nachweis: ${p?.founder_account_key_lineage?.length ?? 0}`);
  ok(!!p, "A3a die Gruenderin stellt nach der Abloese einen neuen Nachweis aus");
  const r = emmaImEigenenProzess(paketNachher, gesund.meta.id, "mit Beleg");
  console.log(`   A3b MIT Beleg, eigener Prozess -> lief: ${r.ranDurch}, Gruppe: ${r.gruppe}, Quittung: ${r.filed}`);
  ok(r.ranDurch && r.gruppe && r.filed === "yes",
    "A3b EHRLICHER SCHLUESSELWECHSEL kommt durch — der mitgereiste Beleg traegt ihn");
  const ohneBeleg = JSON.parse(JSON.stringify(paketNachher));
  delete ohneBeleg.groupMeta.founderProof.founder_account_key_lineage;
  const r2 = emmaImEigenenProzess(ohneBeleg, gesund.meta.id, "ohne Beleg");
  console.log(`   A3c OHNE Beleg, eigener Prozess -> lief: ${r2.ranDurch}, Gruppe: ${r2.gruppe}, Quittung: ${r2.filed}`);
  ok(r2.ranDurch && r2.gruppe === false && r2.filed === "not-yet",
    "A3c GEGENPROBE: ohne den Beleg faellt genau dieser Nachweis durch — gemessen wird der Beleg");
}

// A4 — UND BLEIBT ES SO? Der Nachweis wird EINMAL ausgestellt und abgelegt.
// Vor 2038 behielt er seinen Zukunfts-Stempel, auch nachdem die Uhr wieder
// stimmte — die Gruppe kam dann bei keinem Mitglied je an.
{
  const echt = Date.now;
  Date.now = () => echt() + 10 * 60000;
  let schief;
  try { schief = await alsAras(); } finally { Date.now = echt; }
  const stempelBeimAnlegen = schief.paket.groupMeta.founderProof.issued_at;
  store.clear();
  for (const [k, v] of schief.speicher) store.set(k, v);
  gesendet.length = 0;
  erreichbar = new Set([EMMA.deviceId]);
  await announceNewGroup(schief.meta.id);
  const zweites = gesendet[0]?.evt;
  const stempelDanach = zweites?.groupMeta?.founderProof?.issued_at;
  const nochZukunft = typeof stempelDanach === "number" && stempelDanach > Date.now() + anker.FUTURE_TOLERANCE_MS;
  console.log(`   A4  Stempel beim Anlegen: +${Math.round((stempelBeimAnlegen - Date.now()) / 60000)} min; beim zweiten Senden mit richtiger Uhr: +${Math.round((stempelDanach - Date.now()) / 60000)} min, noch in der Zukunft: ${nochZukunft}`);
  ok(typeof stempelDanach === "number", "A4 das zweite Paket traegt ueberhaupt einen Nachweis (sonst misst die Zeile nichts)");
  ok(nochZukunft === false,
    "A4 der ueberholte Stempel wird beim naechsten Ankuendigen ersetzt — vor 2038 blieb er stehen, und die Gruppe kam nie an");
  const r = emmaImEigenenProzess(zweites, schief.meta.id, "uhr zweitversuch");
  console.log(`   A4b zweiter Versuch bei Emma (eigener Prozess) -> lief: ${r.ranDurch}, Gruppe: ${r.gruppe}, Quittung: ${r.filed}`);
  ok(r.ranDurch && r.gruppe && r.filed === "yes",
    "A4b HEILT: sobald die Uhr wieder stimmt, unterschreibt der Absender neu und die Gruppe kommt an");
  const stempelHeil = zweites.groupMeta.founderProof.issued_at;
  gesendet.length = 0;
  await announceNewGroup(schief.meta.id);
  const drittes = gesendet[0]?.evt;
  console.log(`   A4c drittes Ankuendigen -> Stempel gleich geblieben: ${drittes?.groupMeta?.founderProof?.issued_at === stempelHeil}`);
  ok(!!drittes?.groupMeta?.founderProof && drittes.groupMeta.founderProof.issued_at === stempelHeil,
    "A4c GEGENPROBE: danach wird NICHT bei jedem Ankuendigen neu unterschrieben — genau einmal");
}

console.log("\n== B) Ausgang 2: verdict !== accept && !senderIsOwner ==");

// Dieser Ausgang liegt HINTER dem `reject`-Rueckgabewert, kann also nur bei
// `unbound` greifen — und dort kommt die Owner-Rolle aus der mitgeschickten Liste.
{
  const ohne = await alsAras({ kontoSchluessel: null });
  const liste = ohne.paket?.members ?? [];
  const senderAlsOwner = liste.some((m) => m.deviceId === ARAS.deviceId && m.role === "owner");
  console.log(`   B1  alte Sorte, Liste am Paket: ${liste.length} Mitglieder, Absender als owner: ${senderAlsOwner}`);
  ok(senderAlsOwner, "B1 bei der alten Sorte traegt die mitgereiste Liste den Absender als owner");
  const r = await alsEmma(ohne.paket, ohne.meta.id, { kontakt: false });
  console.log(`   B2  Emma hat ihn NICHT als Kontakt -> Gruppe: ${r.gruppe}, Quittung: ${r.urteil?.filed}`);
  ok(r.gruppe, "B2 ein fehlender Kontakt haelt die Einladung NICHT auf — die Liste am Paket traegt sie");
}


// ════ C) 2038s — WAS DIE EINGELADENE DAVON ERFAEHRT ════
//
// Der Uhren-Fall ist der eine ehrlich erreichbare (A2/A4 oben). Bis 2038s endete
// er auf ihrer Seite spurlos. Jetzt steht ein Grund da — unter zwei harten
// Bedingungen, und beide werden hier gefahren.
//
// IM EIGENEN PROZESS, aus demselben Grund wie A3: die Abloese oben hat in DIESEM
// Prozess ARAS' alten Konto-Schluessel als abgeloest gelernt (modul-weite Karten
// in `account-key-lineage.ts`). `founderProofOnlyStampAhead` prueft die
// Unterschrift mit — und wuerde hier an der Abloese scheitern statt an der Uhr.
// Gemessen: `uhr-allein=false` bei gesetzter Zeile, also aus dem falschen Grund
// still. Der Kindprozess hat nie eine Abloese gesehen.
console.log("\n== C) Der Grund auf ihrem Schirm ==");
const unpruef = await import("../src/app/lib/group-invite-uncheckable.ts");

// Das Paket mit vorgehender Uhr, EINMAL gebaut und dann wiederverwendet.
let schiefesPaket, schiefeGruppe;
{
  const echt = Date.now;
  Date.now = () => echt() + 10 * 60000;
  let v;
  try { v = await alsAras(); } finally { Date.now = echt; }
  schiefesPaket = v.paket;
  schiefeGruppe = v.meta.id;
  buehne(!!schiefesPaket?.groupMeta?.founderProof, "Buehne: das schiefe Paket traegt einen vollstaendigen Nachweis");
}

{
  const r = emmaImEigenenProzess(schiefesPaket, schiefeGruppe, "uhr mit zeile", { kontakt: true });
  console.log(`   C1  mit Zeile -> lief: ${r.ranDurch}, Eintraege: ${r.unpruefbar?.length}, Quittung: ${r.filed}`);
  ok(r.ranDurch && r.unpruefbar?.length === 1 && r.unpruefbar[0].senderDeviceId === ARAS.deviceId,
    "C1 mit einer Zeile zu ihm: der Grund wird vermerkt, unter SEINER Kennung");
  ok(r.filed === "not-yet" && r.gruppe === false,
    "C1b …und das Urteil bleibt unveraendert — es entsteht keine Gruppe und keine Quittung");
  const roh = JSON.stringify(r.unpruefbar);
  ok(!/Familie/.test(roh) && !/Aras/.test(roh),
    "C1c KEIN TEXT VON DER LEITUNG im Gemerkten — kein Gruppen-Name, kein Absender-Name (**S17**)");
}
{
  const r = emmaImEigenenProzess(schiefesPaket, schiefeGruppe, "uhr ohne zeile", { kontakt: false });
  console.log(`   C2  ohne Zeile -> lief: ${r.ranDurch}, Eintraege: ${r.unpruefbar?.length}`);
  ok(r.ranDurch && r.unpruefbar?.length === 0,
    "C2 OHNE Zeile zu ihm: nichts auf ihrem Schirm — ein Fremder setzt hier keine Zeile (**S13**)");
}
{
  // NICHT die Uhr: derselbe Weg, aber die Unterschrift deckt nicht. Dann steht
  // dort auch kein Satz ueber eine Uhr, die niemand gemessen hat (**A17**).
  const kaputt = JSON.parse(JSON.stringify(schiefesPaket));
  kaputt.groupMeta.founderProof.account_signature =
    kaputt.groupMeta.founderProof.account_signature.split("").reverse().join("");
  const r = emmaImEigenenProzess(kaputt, schiefeGruppe, "uhr aber unterschrift kaputt", { kontakt: true });
  console.log(`   C3  Uhr voraus, aber Unterschrift kaputt -> lief: ${r.ranDurch}, Eintraege: ${r.unpruefbar?.length}`);
  ok(r.ranDurch && r.unpruefbar?.length === 0,
    "C3 GEGENPROBE: liegt es nicht NUR an der Uhr, steht kein Uhren-Satz da");
}
{
  // Und ein gesundes Paket erzeugt ueberhaupt nichts — sonst maesse C1 nur,
  // dass der Zweig ueberhaupt laeuft.
  const r = emmaImEigenenProzess(gesund.paket, gesund.meta.id, "gesund ohne vermerk", { kontakt: true });
  console.log(`   C4  gesundes Paket -> lief: ${r.ranDurch}, Gruppe: ${r.gruppe}, Eintraege: ${r.unpruefbar?.length}`);
  ok(r.ranDurch && r.gruppe && r.unpruefbar?.length === 0,
    "C4 GEGENPROBE: eine Einladung, die aufgeht, vermerkt nichts");
}
{
  // HEILUNG: erst der Uhren-Fall, dann kommt von demselben Menschen etwas durch.
  // Beides in EINEM Kindprozess, sonst faengt der zweite bei leerem Speicher an.
  const paketDanach = (await alsAras()).paket;
  const r = emmaImEigenenProzess(schiefesPaket, schiefeGruppe, "heilung", { kontakt: true, danach: paketDanach });
  console.log(`   C5  vorher: ${r.unpruefbar?.length}, nach einer Einladung, die durchkommt: ${r.unpruefbarDanach?.length}`);
  ok(r.ranDurch && r.unpruefbar?.length === 1 && r.unpruefbarDanach?.length === 0,
    "C5 kommt von ihm etwas durch, verschwindet die Zeile von allein (**P16**)");
}
{
  // Der Deckel. Je Absender EIN Eintrag ist die erste Grenze; der Deckel ist die zweite.
  store.clear();
  for (let i = 0; i < unpruef.MAX_UNCHECKABLE + 5; i++) unpruef.noteUncheckableInvitation(`geraet-${i}`, 1000 + i);
  const liste = unpruef.loadUncheckableInvitations();
  console.log(`   C6  ${unpruef.MAX_UNCHECKABLE + 5} Absender -> ${liste.length} Eintraege, aeltester: ${liste[0]?.senderDeviceId}`);
  ok(liste.length === unpruef.MAX_UNCHECKABLE, "C6 der Deckel haelt");
  ok(!liste.some((e) => e.senderDeviceId === "geraet-0") && liste.some((e) => e.senderDeviceId === `geraet-${unpruef.MAX_UNCHECKABLE + 4}`),
    "C6b …und am Deckel geht der AELTESTE, nicht die frischeste Auskunft");
  store.clear();
  unpruef.noteUncheckableInvitation("derselbe", 1);
  unpruef.noteUncheckableInvitation("derselbe", 2);
  ok(unpruef.loadUncheckableInvitations().length === 1,
    "C6c je Absender EIN Eintrag — eine zweite abgelehnte Einladung stapelt nicht");
}

// ════ D) 2038s — der Knopf, aus der Quelle ════
//
// Der Kreis laeuft ohne Browser nicht; was hier gemessen wird, ist die Stelle
// und die Bedingung, nicht das Bild.
console.log("\n== D) Erneut senden ==");
{
  const kreis = readFileSync(new URL("../src/app/components/KreisScreen.tsx", import.meta.url), "utf8");
  const code = kreis.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const ab = code.indexOf("groupInviteStatus(chat.id)");
  const bis = code.indexOf("allGroups.length > 0 ?", ab);
  warnPoint(ab > 0 && bis > ab, "Buehne: die Stand-Zeile steht vor der Gruppen-Liste");
  const zeile = code.slice(ab, bis);
  warnPoint(/stand === "stopped" &&[\s\S]{0,1200}kreis\.inviteRetry"\)\}/.test(zeile),
    "D1 der Knopf haengt an `stopped` — und nur daran");
  warnPoint(!/stand === "lost"[\s\S]{0,200}kreis\.inviteRetry"/.test(zeile),
    "D2 …nicht an `lost`, das der naechste Start von selbst aufgreift");
  const knopfPos = zeile.indexOf('kreis.inviteRetry"');
  const satzPos = zeile.indexOf('kreis.inviteStopped');
  warnPoint(satzPos > 0 && knopfPos > satzPos,
    "D3 der Knopf steht UNTER dem Satz, nicht daneben — die Zeile traegt einen Grund (0.1.68)");
  warnPoint(/InlineError id=\{`invite-retry-/.test(zeile) && /kreis\.inviteRetryFailed/.test(zeile),
    "D4 …mit der Absage darunter, immer gerendert (0.1.56)");
  warnPoint(/aria-label=\{t\("kreis\.inviteRetryAria"/.test(zeile),
    "D5 …und einem aria-label, das die Gruppe benennt");
  // Ihre Zeile: KEIN Gruppen-Name, und der Name kommt aus der Kaskade.
  const ihr = code.slice(code.indexOf("snapshot.uncheckableInvites.map("));
  const ihrEnde = ihr.indexOf("</LiveRegion>");
  const ihreZeile = ihr.slice(0, ihrEnde > 0 ? ihrEnde : 2000);
  warnPoint(/resolveGroupSenderName\(/.test(ihreZeile),
    "D6 ihr Name kommt aus der Kaskade (0.1.60), nicht vom Draht");
  warnPoint(!/inviteUnnamedGroup|\.name\b/.test(ihreZeile),
    "D7 …und der Gruppen-Name steht dort gar nicht (**S17**)");
}
{
  const texte = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8")).kreis;
  warnPoint(!/Lege die Gruppe neu an/.test(texte.inviteStopped),
    "D8 der alte Rat „lege die Gruppe neu an“ steht nicht mehr da — der Knopf hat ihn ersetzt");
  for (const k of ["inviteRetry", "inviteRetryAria", "inviteRetryFailed", "inviteUncheckable"]) {
    warnPoint(typeof texte[k] === "string" && texte[k].length > 0, `D9 ${k} hat seinen Satz`);
  }
  warnPoint(!/sein Gerät|seine Uhr|dein Gerät geht/.test(texte.inviteUncheckable)
    && /einem der beiden/.test(texte.inviteUncheckable),
    "D10 ihr Satz zeigt auf KEIN Geraet — der Versatz ist symmetrisch (**P9**, **A17**)");
}

// ════ E) 2038s — was der Knopf WIRKLICH tut ════
//
// D misst die Stelle, E den Weg: aus App.tsx geschnitten wie die beiden
// Absender-Stuecke oben, mit der echten Outbox und der echten Frist.
console.log("\n== E) Der Knopf, gefahren ==");
{
  const qRetry = schneideCallback("retryGroupInvite");
  buehne(qRetry.length > 50, "Buehne: `retryGroupInvite` aus App.tsx geschnitten");
  const retryGroupInvite = baue(qRetry, {
    announceNewGroup,
    groupInviteStatus: stand.groupInviteStatus,
    useCallback: (f) => f,
  });

  // Eine Gruppe in den Zustand `stopped` bringen: niemand erreichbar, dann die
  // Frist der geparkten Eintraege ablaufen lassen.
  store.clear();
  store.set("aregoland_identity", JSON.stringify(ARAS));
  store.set("aregoland_account_key", JSON.stringify(ARAS_KONTO));
  FSK(18);
  gesendet.length = 0;
  erreichbar = new Set();
  const meta = await createGroupWithCard({
    name: "Familie",
    owner: { deviceId: ARAS.deviceId, displayName: "Aras", role: "owner" },
    members: [{ deviceId: EMMA.deviceId, displayName: "Emma", role: "member" }],
  });
  await announceNewGroup(meta.id);
  const schluessel = [...store.keys()].filter((k) => k.startsWith(ausgang.GROUP_EVENT_PENDING_PREFIX));
  buehne(schluessel.length > 0, "Buehne: die Einladung wartet in der Outbox");
  const altern = (bis) => {
    for (const k of schluessel) {
      const q = JSON.parse(store.get(k) ?? "[]");
      for (const e of q) if (e.evt?.groupId === meta.id) e._receipt = { ...(e._receipt ?? {}), triesUntil: bis };
      store.set(k, JSON.stringify(q));
    }
  };
  altern(Date.now() - 1);
  buehne(stand.groupInviteStatus(meta.id) === "stopped", "Buehne: der Zustand ist `stopped`");
  const fristVorher = JSON.parse(store.get(schluessel[0]) ?? "[]")[0]?._receipt?.triesUntil;

  gesendet.length = 0;
  const ok1 = await retryGroupInvite(meta.id);
  const danach = stand.groupInviteStatus(meta.id);
  const paket = gesendet[0]?.evt;
  const fristNachher = JSON.parse(store.get(schluessel[0]) ?? "[]")[0]?._receipt?.triesUntil;
  console.log(`   E1  Antwort: ${ok1}, Zustand danach: ${danach}, Paket: ${paket?.action}, Frist ${fristVorher} -> ${fristNachher}`);
  ok(ok1 === true, "E1 der Knopf meldet, dass etwas hinausgegangen ist");
  ok(paket?.action === "group_announce",
    "E1b …und zwar die VOLLE Einladung, nicht `member_added` (das wuerde drueben abgewiesen)");
  ok(danach === "on-the-way",
    "E1c …der Zustand wandert von `stopped` nach `unterwegs` — die Zeile sagt es von allein");
  ok(typeof fristNachher === "number" && fristNachher > Date.now(),
    "E1d …und die Frist ist frisch: weil ein MENSCH gedrueckt hat, darf sie das (0.1.68)");

  // GEGENPROBE: ohne Identitaet geht nichts hinaus — und der Knopf sagt es,
  // statt einen Erfolg zu behaupten (**P16**).
  altern(Date.now() - 1);
  buehne(stand.groupInviteStatus(meta.id) === "stopped", "Buehne: wieder `stopped`");
  store.delete("aregoland_identity");
  gesendet.length = 0;
  const ok2 = await retryGroupInvite(meta.id);
  console.log(`   E2  ohne Identitaet -> Antwort: ${ok2}, gesendet: ${gesendet.length}`);
  ok(ok2 === false && gesendet.length === 0,
    "E2 GEGENPROBE: ging nichts hinaus, meldet der Knopf `false` — daran haengt die Absage an der Zeile");
}

console.log(`\nERGEBNIS: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
