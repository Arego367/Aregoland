// 2038i (Support #130) — NUR die Empfangs-Seite, in einem EIGENEN Prozess.
//
// Warum getrennt: `account-key-lineage.ts` hält die gelernten Ablösungen in
// modul-weiten Karten (`proven`, `successors`). Laufen Absenderin und Empfänger
// im selben Prozess, kennt der Empfänger die Ablösung schon, bevor das Paket
// ankommt — und dann misst die Gegenprobe das Gedächtnis des Prozesses statt
// des Belegs am Paket. Hier hat dieser Prozess nie eine Ablösung gesehen.
//
// Liest {paket, gruppenId, emma} als JSON von argv[2], schreibt eine Zeile JSON.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = { _m: new Map(), getItem(k){return this._m.has(k)?this._m.get(k):null;}, setItem(k,v){this._m.set(k,String(v));}, removeItem(k){this._m.delete(k);} };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener(){}, removeEventListener(){}, createElement(){return {style:{}};}, documentElement:{style:{}}, body:{} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener(){}, removeEventListener(){} });
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, i){ this.type=t; this.detail=i?.detail; } };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { readFileSync } = await import("node:fs");
const ts = (await import("typescript")).default;
const eingabe = JSON.parse(readFileSync(process.argv[2], "utf8"));

const gruppen = await import("../src/app/lib/menschen-group-members.ts");
const chats = await import("../src/app/lib/chats.ts");
const raeume = await import("../src/app/lib/room-id.ts");
const anker = await import("../src/app/lib/group-founder-binding.ts");
const entfernt = await import("../src/app/lib/group-removal.ts");
const aufnahme = await import("../src/app/lib/group-guardian-admission.ts");
const { parkGroupInvitation } = await import("../src/app/lib/group-invitation-apply.ts");
const helfer = await import("../src/app/lib/app-helpers.ts");
const { NO_NAME } = await import("../src/app/lib/shareable-name.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof } = await import("../src/app/lib/task-invitations.ts");
const { decideNotif } = await import("../src/app/lib/notif-gate.ts");
const { followGroupMove, mayAnnounceGroupMove } = await import("../src/app/lib/group-move.ts");

function baue(quelle, bausteine) {
  const js = ts.transpileModule("(" + quelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.Preserve } })
    .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "");
  return new Function(...Object.keys(bausteine), "return " + js + ";")(...Object.values(bausteine));
}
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
const empfange = baue(schneideEmpfangsWeg(), {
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

const unpruef = await import("../src/app/lib/group-invite-uncheckable.ts");

store.set("aregoland_identity", JSON.stringify(eingabe.emma));
saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "self" });
// 2038s: Hat sie schon eine Zeile zu ihm? Das entscheidet, ob ein Grund auf
// ihren Schirm darf (**S13**) — der Aufrufer sagt es, damit beide Faelle
// gefahren werden koennen.
if (eingabe.kontakt) {
  store.set("aregoland_contacts", JSON.stringify([{ deviceId: eingabe.absenderId, displayName: "Aras" }]));
}
// Ein zweites Paket hinterher, fuer die Heilung: kommt von demselben Menschen
// etwas durch, muss seine Zeile von allein verschwinden.
const urteil = await empfange(`${eingabe.emma.deviceId}:${eingabe.absenderId}`, eingabe.paket);
await new Promise((r) => setTimeout(r, 30));
const zeilenNachErstem = unpruef.loadUncheckableInvitations();
if (eingabe.danach) {
  await empfange(`${eingabe.emma.deviceId}:${eingabe.absenderId}`, eingabe.danach);
  await new Promise((r) => setTimeout(r, 30));
}
console.log(JSON.stringify({
  ranDurch: true,
  filed: urteil?.filed ?? null,
  gruppe: gruppen.loadGroupMeta(eingabe.gruppenId) !== null
    || gruppen.loadGroupMembers(eingabe.gruppenId).length > 0
    || chats.loadPersistedChats().some((c) => c.id === eingabe.gruppenId),
  gehalten: !!aufnahme.heldGroupInvitation(eingabe.gruppenId),
  unpruefbar: zeilenNachErstem,
  unpruefbarDanach: unpruef.loadUncheckableInvitations(),
}));
