// Der Sende-Ausweis am ECHTEN P2PManager — der Riegel liegt im Wert, nicht im
// Typ (Deckblatt 1825, Schritt P, Card 0.68).
//
// DER ANLASS. Bis 1825p lebte die Marke nur im Uebersetzer, und ein Typ laesst
// sich immer behaupten. Der Pruefer hat drei Formen gemessen, mit denen eine
// Wiederholung ohne Meldung hinausging, waehrend tsc, eslint und beide Riegel
// gruen blieben (1825r):
//
//   M6  ein generischer Helfer `<T>(x: unknown) => x as T`, bei `<SendRoom>`;
//   M7  ein Eintrag samt Raum, zurueckgelesen ueber `readLocalList<T>`;
//   M8  ein Sende-Weg ohne Marke, der Eintraege der Sorte `message` verschickt
//       (`sendTaskDiscussion`).
//
// DIE ZUSICHERUNG. Ein Sende-Weg, der einen Ausweis verlangt, sendet NUR mit
// einem gueltigen aus dem Register von `send-room.ts` — egal, wie der Wert
// geschrieben oder getypt ist. Drei Teile:
//
//  1. FORM: In jedem Sende-Weg des Managers, dessen Parameter den Ausweis
//     verlangt, wird der Ausweis NUR an `admitSendRoom` gegeben, und dessen
//     Ergebnis entscheidet, bevor irgendetwas anderes passiert. Ein Weg, der den
//     Ausweis vorher liest (`room.roomId`), hat keinen Riegel.
//  2. VERHALTEN, NEIN: jeder dieser Wege, mit jeder Form, die kein Ausweis ist,
//     gibt `false` (Gruppen-Wege: `delivered:false` je Mitglied), und auf der
//     Leitung liegt danach kein einziger Rahmen mehr als vorher.
//  3. VERHALTEN, JA: mit einem gueltigen Ausweis geht es hinaus — sonst hiesse
//     jedes Nein oben nur, dass der Aufbau nicht sendet.
//
// Der Manager ist der echte; ersetzt sind nur die Leitung (ein offener Kanal,
// der mitschreibt) und die Verschluesselung (gibt den Klartext durch) — beides
// hinter dem Riegel, also nicht Teil dessen, was hier gemessen wird.
//
// GEMESSEN gegen 50866bcb plus Umbau, je 3 Laeufe. Hier (Node 22.22.1) heil
// GRUEN: 21 Einzel-Wege, 3 Gruppen-Wege, 7 Formen, 168 Versuche, 168
// Abweisungen, 0 Rahmen. Gate-Maschine (Node 22.23.2, eigene Buehne): heil 3/3
// GRUEN, A4 3/3 ROT.
//
//   A1  sendPoll liest den Raum selbst, ohne Pruefung        3/3 rot  Form
//   A2  sendTaskDiscussion ohne Pruefung (M8 am Manager)     3/3 rot  Form
//   A3  sendGroupEvent: die Schleife prueft nicht            3/3 rot  Form (Schleife)
//   A4  das Register nimmt jedes Objekt mit roomId           3/3 rot  Nein (M7-Ausweis aus readLocalList)
//   A4b das Register nimmt Strings                           3/3 rot  Nein (roher Raum-String)
//   A5  die Nachsende-Tuer zieht nicht ein                   3/3 rot  Nein (Ausweis nach dem Rueckruf)
//   G1  Pruefung, Aussteller und Parameter durchgehend       0/3 rot  GRUEN GEBLIEBEN, wie es sein muss —
//       umbenannt (admitSendRoom -> pruefeAusweis …)                  die Pruefung wird am Import erkannt
//
// A1–A3 sterben an der Form, A4/A4b/A5 am Verhalten — jede Haelfte hat ihren
// eigenen Mutanten, denn einer, der an der Form stirbt, belegt das Verhalten
// nicht. Die Ja-Haelfte hat keinen: sie ist der Anker, ohne den jedes Nein nur
// hiesse, dass der Aufbau nicht sendet (dazu die Gegenprobe am Ende).
//
// DIE DREI FORMEN IM HOOK (`use-p2p-handlers.ts`), als Mutanten im Poll- und
// Text-Flush gesetzt: M7 (readLocalList) und M6 (generischer Helfer) bleiben in
// `send-room-herkunft.smoke.mjs` gruen (A13, A14 je 0/3), und kein Knoten-Lauf
// faehrt den Hook. Senden wuerden sie nicht — das misst dieser Lauf mit genau
// diesen Formen am Manager. M8 mit rohem Raum ist dort rot (A12 3/3).
//
// Laeuft als:  npx tsx tests/send-room-ausweis.smoke.mjs

import ts from "typescript";
import { readFileSync } from "node:fs";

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); };

// ── 1. Form: der Ausweis geht nur an admitSendRoom ──────────────────────────
const QUELLE = "src/app/lib/p2p-manager.ts";
const sf = ts.createSourceFile(QUELLE, readFileSync(QUELLE, "utf8"), ts.ScriptTarget.Latest, true);

/**
 * DIE PRUEF-FUNKTION, gefunden an ihrer HERKUNFT, nicht an ihrem Namen: der
 * einzige Wert, den der Manager aus `send-room` importiert. Wer sie umbenennt,
 * aendert nichts an der Sache und soll diesen Lauf nicht rot machen (1575c).
 */
const pruefer = [];
ts.forEachChild(sf, (n) => {
  if (!ts.isImportDeclaration(n) || !/send-room["']$/.test(n.moduleSpecifier.getText(sf))) return;
  if (n.importClause?.isTypeOnly) return;
  for (const e of n.importClause?.namedBindings?.elements ?? []) if (!e.isTypeOnly) pruefer.push(e.name.text);
});
ok(pruefer.length === 1, `Vorbedingung: der Manager importiert genau einen Wert aus send-room — die Pruefung (${pruefer.join(", ")})`);
const PRUEFER = pruefer[0];

/** Der Typ-Text eines Parameters, ohne Leerraum. */
const typText = (n) => (n.type ? n.type.getText(sf).replace(/\s+/g, "") : "");

/** Methoden der Klasse P2PManager mit dem Namen des Ausweis-Parameters bzw. der Gruppen-Liste. */
const einzel = new Map();   // Methode -> Parametername
const gruppe = new Set();   // Methoden, deren Argument-Objekt `perMemberRoomIds` mit Ausweis traegt
ts.forEachChild(sf, (n) => {
  if (!ts.isClassDeclaration(n) || n.name?.text !== "P2PManager") return;
  for (const m of n.members) {
    if (!ts.isMethodDeclaration(m) || !m.body || !ts.isIdentifier(m.name)) continue;
    for (const p of m.parameters) {
      if (!ts.isIdentifier(p.name)) continue;
      if (typText(p) === "SendRoom") einzel.set(m.name.text, p.name.text);
      else if (/perMemberRoomIds:Array<\{deviceId:string;room:SendRoom\}>/.test(typText(p))) gruppe.add(m.name.text);
    }
  }
});
ok(einzel.size >= 20, `Vorbedingung: die Einzel-Wege mit Ausweis sind gefunden (${einzel.size})`);
ok(einzel.has("sendTaskDiscussion"), "…darunter sendTaskDiscussion — er schickt Eintraege der Sorte `message` (M8)");
ok(gruppe.size === 3, `Vorbedingung: die drei Gruppen-Wege sind gefunden (${[...gruppe].join(", ")})`);

/**
 * Wird der Ausweis in dieser Methode NUR als erstes Argument der Pruefung
 * benutzt? `lies(n)` sagt, ob ein Knoten der Ausweis ist.
 */
function nurZumPruefen(body, istAusweis) {
  const falsch = [];
  const visit = (n) => {
    if (istAusweis(n)) {
      const p = n.parent;
      const erlaubt = p && ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === PRUEFER && p.arguments[0] === n;
      if (!erlaubt) falsch.push(n.getText(sf) + " @" + (sf.getLineAndCharacterOfPosition(n.getStart()).line + 1));
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(body);
  return falsch;
}
/** Steht die Pruefung vorn: erste Anweisung `const x = <Pruefung>(…)`, zweite `if (x === null) …`? */
function pruefungVorn(stmts) {
  const [a, b] = stmts;
  if (!a || !ts.isVariableStatement(a)) return false;
  const d = a.declarationList.declarations[0];
  if (!d?.initializer || !ts.isCallExpression(d.initializer) || d.initializer.expression.getText(sf) !== PRUEFER) return false;
  return !!b && ts.isIfStatement(b) && new RegExp(`^${d.name.getText(sf)}===null$`).test(b.expression.getText(sf).replace(/\s+/g, ""));
}
const formFehler = [];
ts.forEachChild(sf, (n) => {
  if (!ts.isClassDeclaration(n) || n.name?.text !== "P2PManager") return;
  for (const m of n.members) {
    if (!ts.isMethodDeclaration(m) || !m.body || !ts.isIdentifier(m.name)) continue;
    const name = m.name.text;
    if (einzel.has(name)) {
      const param = einzel.get(name);
      if (!pruefungVorn(m.body.statements)) formFehler.push(`${name}: die Pruefung steht nicht als erste Anweisung`);
      const f = nurZumPruefen(m.body, (x) => ts.isIdentifier(x) && x.text === param && !(ts.isPropertyAccessExpression(x.parent) && x.parent.name === x));
      if (f.length) formFehler.push(`${name}: der Ausweis wird ausserhalb der Pruefung benutzt (${f.join(", ")})`);
    }
    if (gruppe.has(name)) {
      // Je Mitglied: die Schleife ueber perMemberRoomIds prueft `x.room` als Erstes.
      let schleifen = 0;
      const visit = (k) => {
        if (ts.isForOfStatement(k) && /perMemberRoomIds$/.test(k.expression.getText(sf))) {
          schleifen++;
          const v = k.initializer.declarations?.[0]?.name?.getText(sf);
          const stmts = ts.isBlock(k.statement) ? k.statement.statements : [];
          if (!pruefungVorn(stmts)) formFehler.push(`${name}: die Schleife prueft den Ausweis nicht als Erstes`);
          const f = nurZumPruefen(k.statement, (x) => ts.isPropertyAccessExpression(x) && x.name.text === "room" && x.expression.getText(sf) === v);
          if (f.length) formFehler.push(`${name}: der Ausweis wird ausserhalb der Pruefung benutzt (${f.join(", ")})`);
        }
        ts.forEachChild(k, visit);
      };
      visit(m.body);
      if (schleifen !== 1) formFehler.push(`${name}: ${schleifen} Schleifen ueber perMemberRoomIds statt einer`);
      // Und kein anderer Zugriff auf die Liste, der am Riegel vorbei ginge.
      const zugriffe = (m.body.getText(sf).match(/perMemberRoomIds/g) ?? []).length;
      if (zugriffe !== 1) formFehler.push(`${name}: perMemberRoomIds wird ${zugriffe}× gelesen statt einmal (in der Schleife)`);
    }
  }
});
ok(formFehler.length === 0, `jeder Weg mit Ausweis prueft ihn als Erstes und benutzt ihn sonst nicht${formFehler.length ? " — " + formFehler.join(" | ") : ""}`);

// ── Der echte Manager, eine Leitung, die mitschreibt ───────────────────────
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
const tuer = await import("../src/app/lib/delivery-pipeline.ts");
const { resendFromQueue } = await import("../src/app/lib/delivery-resend.ts");
const { admitSendRoom, sendRoomRejections } = await import("../src/app/lib/send-room.ts");
const { writeLocalList, readLocalList } = await import("../src/app/lib/local-store.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

const ICH = "geraet-ich-00000000000000";
const PEER = "geraet-peer-0000000000000";
const RAUM = deriveRoomId(ICH, PEER);

const manager = new P2PManager();
const rahmen = [];
manager.conns.set(RAUM, {
  roomId: RAUM, pc: null, sessionKey: null, signalSession: { geprueft: true },
  channel: { readyState: "open", bufferedAmount: 0, send: (x) => rahmen.push(x), addEventListener() {}, removeEventListener() {} },
});
manager.encryptForConn = async (_c, klartext) => klartext;
ok(manager.getCallChannelSecurity(RAUM) === "signal", "Vorbedingung: die Leitung gilt als gepruefte Signal-Linie");

// ── 3. Ja: mit gueltigem Ausweis geht es hinaus ─────────────────────────────
const [ziel] = tuer.deliveryTargetsFor("group-timeline", { fromDeviceId: ICH, anchors: [PEER] });
ok(!!ziel && ziel.roomId === RAUM, "Vorbedingung: die Tuer liefert den Ausweis fuer die verdrahtete Leitung");
let r0 = rahmen.length;
ok((await manager.send(ziel.room, "hallo")) === true && rahmen.length === r0 + 1, "ein Ausweis der Tuer: der Text geht hinaus");
r0 = rahmen.length;
const perResend = await resendFromQueue({ kind: "message", roomId: RAUM, receipt: null, unackedBefore: 0, via: "queue" },
  (raum) => manager.sendTaskDiscussion(raum, "kommentar", "tdm-1", "task-1", "Aufgabe"));
ok(perResend === true && rahmen.length === r0 + 1, "im Rueckruf der Nachsende-Tuer: der Aufgaben-Kommentar geht hinaus");
r0 = rahmen.length;
const grp = await manager.sendGroupEvent({ evt: { _t: "group_event", groupId: "g1", action: "meta_updated" }, perMemberRoomIds: [{ deviceId: PEER, room: ziel.room }] });
ok(grp.length === 1 && grp[0].delivered === true && rahmen.length === r0 + 1, `ein Gruppen-Weg mit Ausweis: das Mitglied wird bedient (${JSON.stringify(grp)})`);

// ── 2. Nein: jede Form, die kein Ausweis ist, sendet nichts ────────────────
let aufgehoben = null;
await resendFromQueue({ kind: "message", roomId: RAUM, receipt: null, unackedBefore: 0, via: "queue" }, async (raum) => { aufgehoben = raum; return true; });
const lade = (x) => x; // M6 — `<T>(x: unknown) => x as T` ist zur Laufzeit nur das
writeLocalList("aregoland_probe_ausweis_1825", [{ roomId: RAUM }, { roomId: ziel.room }]);
const [ausString, ausObjekt] = readLocalList("aregoland_probe_ausweis_1825"); // M7, beide Speicher-Formen
const formen = [
  ["der rohe Raum-String", RAUM],
  ["M6 der String ueber einen generischen Helfer", lade(RAUM)],
  ["M7 ein Eintrag mit Raum-String aus readLocalList", ausString.roomId],
  ["M7 ein gespeicherter Ausweis aus readLocalList", ausObjekt.roomId],
  ["eine Kopie eines echten Ausweises", { ...ziel.room }],
  ["ein Objekt, das genauso aussieht", Object.freeze({ roomId: RAUM })],
  ["ein Ausweis der Nachsende-Tuer nach ihrem Rueckruf", aufgehoben],
];
ok(typeof ausObjekt.roomId === "object" && ausObjekt.roomId?.roomId === RAUM, "Vorbedingung M7: der gespeicherte Ausweis kommt als Objekt mit demselben Raum zurueck");

const dummy = { _t: "probe", groupId: "g1", eventId: "e1", taskId: "t1", listId: "l1", momentId: "m1", poll: {}, plan: {}, item: {} };
let versuche = 0;
const durch = [];
const vorAbweisung = sendRoomRejections();
const vorRahmen = rahmen.length;
for (const [formName, wert] of formen) {
  for (const methode of einzel.keys()) {
    versuche++;
    let erg;
    try {
      erg = methode === "sendFile"
        ? await manager.sendFile(wert, "eA==", "x.bin", "application/octet-stream", "f-1")
        : methode === "sendTaskDiscussion"
          ? await manager.sendTaskDiscussion(wert, "kommentar", "tdm-2", "task-1", "Aufgabe")
          : await manager[methode](wert, dummy, "g1");
    } catch (e) { erg = `WIRFT ${e?.message}`; }
    if (erg !== false) durch.push(`${methode}(${formName}) -> ${erg}`);
  }
  for (const methode of gruppe) {
    versuche++;
    let erg;
    try {
      erg = await manager[methode]({ evt: dummy, groupId: "g1", msgId: "gm-1", text: "x", fileData: "eA==", fileName: "x", fileMime: "x", senderDeviceId: ICH, senderName: "I", perMemberRoomIds: [{ deviceId: PEER, room: wert }] });
    } catch (e) { erg = `WIRFT ${e?.message}`; }
    if (!Array.isArray(erg) || erg.length !== 1 || erg[0].delivered !== false) durch.push(`${methode}(${formName}) -> ${JSON.stringify(erg)}`);
  }
}
ok(versuche === formen.length * (einzel.size + gruppe.size), `Anker: jede Form an jedem Weg versucht (${versuche})`);
ok(durch.length === 0, `kein Weg mit Ausweis nimmt eine Form an, die keiner ist${durch.length ? " — " + durch.slice(0, 6).join(" | ") : ""}`);
ok(rahmen.length === vorRahmen, `auf der Leitung liegt kein einziger Rahmen mehr (${rahmen.length - vorRahmen} neu)`);
ok(sendRoomRejections() - vorAbweisung === versuche, `jeder Versuch ist als Abweisung gezaehlt (${sendRoomRejections() - vorAbweisung} von ${versuche})`);
// M8 ausdruecklich, weil er der Fall ist, den eine Marke am Parameter allein
// nie fing: der rohe Raum an den Kommentar-Weg.
ok((await manager.sendTaskDiscussion(RAUM, "kommentar", "tdm-3", "task-1", "Aufgabe")) === false, "M8: der Aufgaben-Kommentar mit rohem Raum geht nicht hinaus");

// Gegenprobe zum Nein: DERSELBE Aufbau sendet mit einem gueltigen Ausweis noch —
// die Leitung ist also nicht zwischendurch kaputtgegangen.
r0 = rahmen.length;
ok((await manager.send(ziel.room, "noch da")) === true && rahmen.length === r0 + 1, "Gegenprobe: danach sendet derselbe Aufbau mit Ausweis weiter");
void admitSendRoom;

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
