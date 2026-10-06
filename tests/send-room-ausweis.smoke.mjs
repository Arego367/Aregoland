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
//  5. DIE ZUORDNUNG GEGEN EINE ZWEITE QUELLE: jede Aufrufstelle von Tuer,
//     Nachsende-Tuer und Live-Fanout muss zu der Zeile passen, die die
//     Zuordnung dem Weg zuschreibt — und jeder Weg muss an einer solchen
//     Stelle vorkommen. Sonst misst der Lauf die Tabelle gegen sich selbst
//     (Entscheidung des CEO, 1825al).
//  6. DIE WIEDERHOLUNGEN OHNE ZEILE: die Liste im Code
//     (`RESEND_WAYS_WITHOUT_ROW`) ist genau die Menge, die die Ableitung in den
//     Nachsende-Bloecken findet — die Aufzaehlung in der Card war um vier Wege
//     veraltet (1825an).
//  4. SICHTBAR: eine Abweisung steht in der Karte „Zustellung", mit dem Weg und
//     ohne Raum-Kennung; eine angenommene Sendung schreibt dort keine. Bis
//     1825z stand sie nur in der Konsole — und die faellt im Produktions-Bau
//     ganz weg (`drop: ['console']`, am ausgelieferten Buendel gemessen:
//     1825ac). Draussen blieb also gar keine Spur.
//
// Der Manager ist der echte; ersetzt sind nur die Leitung (ein offener Kanal,
// der mitschreibt) und die Verschluesselung (gibt den Klartext durch) — beides
// hinter dem Riegel, also nicht Teil dessen, was hier gemessen wird.
//
// GEMESSEN gegen 50866bcb plus Umbau, je 3 Laeufe. Hier (Node 22.22.1) heil
// GRUEN: 21 Einzel-Wege, 3 Gruppen-Wege, 7 Formen, 168 Versuche, 168
// Abweisungen, 0 Rahmen. Gate-Maschine (Node 22.23.2, eigene Buehne): heil 3/3
// GRUEN, A4 3/3 ROT. Teil 4 (die Abweisung in der Karte) gegen dd17198c plus
// Umbau: hier gruen, Gate-Maschine 3/3 gruen, Z1 dort 3/3 ROT. Die Sorte auf
// dem Ausweis (1825ai) gegen dd17198c plus Umbau: hier gruen (24 Wege je mit
// einer fremden Sorte abgewiesen), Gate-Maschine 3/3 gruen, K1 dort 3/3 ROT.
// Die Abschnitte 5 und 6 (1825al/an) gegen 91484a8d plus Umbau: hier gruen
// (22 Paare Zeile/Weg, 49 Nachsende-Bloecke, 33 Wege ohne Zeile);
// Gate-Maschine heil 3/3 GRUEN, L1 dort 3/3 ROT.
//
//   A1  sendPoll liest den Raum selbst, ohne Pruefung        3/3 rot  Form
//   A2  sendTaskDiscussion ohne Pruefung (M8 am Manager)     3/3 rot  Form
//   A3  sendGroupEvent: die Schleife prueft nicht            3/3 rot  Form (Schleife)
//   A4  das Register nimmt jedes Objekt mit roomId           3/3 rot  Nein (M7-Ausweis aus readLocalList)
//   A4b das Register nimmt Strings                           3/3 rot  Nein (roher Raum-String)
//   A5  die Nachsende-Tuer zieht nicht ein                   3/3 rot  Nein (Ausweis nach dem Rueckruf)
//   Z1  der pruefende Griff schreibt die Abweisung nicht      3/3 rot  Sichtbar („die Abweisung steht in
//       in die Karte                                                  der Karte", 0 Zeilen)
//   K1  die Pruefung sieht die Sorte nicht an                 3/3 rot  Fremde Sorte („kein Weg nimmt einen
//                                                                     Ausweis einer fremden Zeile")
//   K2  die Tuer stellt alles als „message" aus               3/3 rot  Ja (der Gruppen-Weg wird nicht bedient)
//   K5  der Weg fragt die Zuordnung gar nicht                 3/3 rot  Fremde Sorte
//   K4  ein falscher Eintrag in der Zuordnung                 0/3 rot  GEHT HIER DURCH — siehe unten
//   G3  Zuordnung und Sorten-Frage umbenannt                  0/3 rot  GRUEN GEBLIEBEN, wie es sein muss
//   G1  Pruefung, Aussteller und Parameter durchgehend       0/3 rot  GRUEN GEBLIEBEN, wie es sein muss —
//       umbenannt (admitSendRoom -> pruefeAusweis …)                  die Pruefung wird am Import erkannt
//   G2  Griff, Melder und Vorlage-Frage durchgehend          0/3 rot  ebenso (1825y/z)
//       umbenannt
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
// EIN FALSCHER EINTRAG IN DER ZUORDNUNG fiel diesem Lauf bis 1825al nicht auf:
// er mass gegen dieselbe Tabelle (K4 damals 0/3). Seit Abschnitt 5 liest er die
// echten Aufrufstellen dazu — derselbe Mutant ist jetzt hier rot (L1 3/3, Halt
// „jede Aufrufstelle passt zur Zuordnung — NEU: group-area|sendPoll"), und in
// `delivery-diag.smoke.mjs` bleibt er es auch. Was Abschnitt 5 nicht ableiten
// kann, steht dort als Ausnahme mit Grund und ist zweigeteilt belegt.
//
//   L1  eine falsche Zeile in der Zuordnung                  3/3 rot  Abschnitt 5 („jede Aufrufstelle …");
//                                                                     Gate-Maschine ebenfalls 3/3 rot,
//                                                                     je zwei Halte
//   L2  ein Weg fehlt in der Zuordnung                       3/3 rot  „jeder Weg mit Ausweis steht …"
//   L3  die App macht ihren Klingel-Fanout unter anderer     3/3 rot  „die App macht ihren Fanout als
//       Sorte auf                                                    „group-call" auf"
//   N1  ein Weg fehlt in der Liste ohne Zeile                3/3 rot  „jede Wiederholung ohne Zeile …"
//   N2  ein toter Eintrag in derselben Liste                 3/3 rot  „…und nichts steht darin, was es
//                                                                     nicht mehr gibt"
//   N3  ein neuer Weg ohne Zeile in einem Flush-Block        3/3 rot  „jede Wiederholung ohne Zeile …"
//   G4  die Liste durchgehend umbenannt                      0/3 rot  GRUEN GEBLIEBEN, wie es sein muss
//
// Laeuft als:  npx tsx tests/send-room-ausweis.smoke.mjs

import ts from "typescript";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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
ok(pruefer.length >= 1, `Vorbedingung: der Manager holt seine Pruefung aus send-room (${pruefer.join(", ")})`);
const IMPORTE = new Set(pruefer);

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
/**
 * DER GRIFF, DER PRUEFT — gefunden daran, dass er seinen eigenen Ausweis an die
 * eingefuehrte Pruefung weiterreicht, nicht an seinem Namen. Er ist selbst kein
 * Sende-Weg: er sendet nichts, er antwortet mit dem Raum oder mit `null` und
 * schreibt die Abweisung in die Karte (1825z).
 */
let griff = null;
let PRUEFER = null;
for (const [name, param] of einzel) {
  const m = [...(sf.statements.find((n) => ts.isClassDeclaration(n) && n.name?.text === "P2PManager")?.members ?? [])]
    .find((x) => ts.isMethodDeclaration(x) && ts.isIdentifier(x.name) && x.name.text === name);
  // Der Griff ist die Methode, die ihren eigenen Ausweis an eine eingefuehrte
  // Funktion weiterreicht UND deren Antwort als `const` uebernimmt — das ist die
  // Pruefung. Am Namen wird nichts erkannt (1575c).
  // Die Pruefung ist die, deren Antwort der Griff ZURUECKGIBT — er ruft
  // daneben noch eine zweite eingefuehrte Funktion (die Sorte fuer die Karte),
  // und die entscheidet nichts.
  let rueckgabe = null;
  const sucheRueckgabe = (n) => {
    if (ts.isReturnStatement(n) && n.expression && ts.isIdentifier(n.expression)) rueckgabe = n.expression.text;
    ts.forEachChild(n, sucheRueckgabe);
  };
  if (m?.body) sucheRueckgabe(m.body);
  let trifft = null;
  const suche = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer)
      && ts.isIdentifier(n.initializer.expression) && IMPORTE.has(n.initializer.expression.text)
      && n.name.getText(sf) === rueckgabe
      && n.initializer.arguments[0] && ts.isIdentifier(n.initializer.arguments[0]) && n.initializer.arguments[0].text === param) {
      trifft = n.initializer.expression.text;
    }
    ts.forEachChild(n, suche);
  };
  if (m?.body) suche(m.body);
  if (trifft) { griff = name; PRUEFER = trifft; }
}
ok(!!griff && !!PRUEFER, `Vorbedingung: der pruefende Griff ist gefunden (${griff} -> ${PRUEFER})`);
einzel.delete(griff);

ok(einzel.size >= 20, `Vorbedingung: die Einzel-Wege mit Ausweis sind gefunden (${einzel.size})`);
warnPoint(einzel.has("sendTaskDiscussion"), "…darunter sendTaskDiscussion — er schickt Eintraege der Sorte `message` (M8)");
ok(gruppe.size === 3, `Vorbedingung: die drei Gruppen-Wege sind gefunden (${[...gruppe].join(", ")})`);

/**
 * DIE ZUORDNUNG WEG -> ZEILE. Sie steht im Manager, weil nur er weiss, was ein
 * Weg verschickt. Fehlt ein Weg, sendet er gar nichts mehr (geschlossen, aber
 * still) — darum ist die Vollstaendigkeit hier ein Anker, kein Nebensatz.
 */
const tabelle = new Map();
ts.forEachChild(sf, (n) => {
  if (!ts.isVariableStatement(n)) return;
  const d = n.declarationList.declarations[0];
  if (!d || d.name.getText(sf) !== "SEND_WAY_KINDS" || !d.initializer) return;
  const obj = ts.isAsExpression(d.initializer) || ts.isSatisfiesExpression?.(d.initializer) ? d.initializer.expression : d.initializer;
  const roh = ts.isAsExpression(obj) || ts.isSatisfiesExpression?.(obj) ? obj.expression : obj;
  for (const pr of roh.properties ?? []) {
    if (!ts.isPropertyAssignment(pr) || !ts.isArrayLiteralExpression(pr.initializer)) continue;
    tabelle.set(pr.name.getText(sf), pr.initializer.elements.map((e) => e.getText(sf).replace(/['"]/g, "")));
  }
});
ok(tabelle.size > 0, `Vorbedingung: die Zuordnung Weg -> Zeile ist gefunden (${tabelle.size} Wege)`);
const ohneZeile = [...einzel.keys(), ...gruppe].filter((w) => !tabelle.has(w));
warnPoint(ohneZeile.length === 0, `jeder Weg mit Ausweis steht in der Zuordnung${ohneZeile.length ? " — FEHLT: " + ohneZeile.join(", ") : ""}`);

/**
 * Wird der Ausweis in dieser Methode NUR als erstes Argument der Pruefung
 * benutzt? `lies(n)` sagt, ob ein Knoten der Ausweis ist.
 */
function nurZumPruefen(body, istAusweis) {
  const falsch = [];
  const visit = (n) => {
    if (istAusweis(n)) {
      const p = n.parent;
      // Erlaubt: als erstes Argument an den pruefenden Griff. Dazu `typeof` —
      // der Griff selbst fragt so nach der ART des Wertes fuer die Karte, und
      // das liest nichts aus dem Ausweis heraus.
      // Erlaubt: als erstes Argument an den pruefenden Griff — oder, im Griff
      // selbst, an eine der aus send-room eingefuehrten Funktionen. Dazu
      // `typeof`: das liest nichts aus dem Ausweis heraus, es fragt nach der
      // ART des Wertes fuer die Karte.
      const erlaubt = (p && ts.isCallExpression(p) && p.arguments[0] === n
          && (p.expression.getText(sf) === `this.${griff}` || (ts.isIdentifier(p.expression) && IMPORTE.has(p.expression.text))))
        || (p && ts.isTypeOfExpression(p));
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
  if (!d?.initializer || !ts.isCallExpression(d.initializer) || d.initializer.expression.getText(sf) !== `this.${griff}`) return false;
  return !!b && ts.isIfStatement(b) && new RegExp(`^${d.name.getText(sf)}===null$`).test(b.expression.getText(sf).replace(/\s+/g, ""));
}
const formFehler = [];
ts.forEachChild(sf, (n) => {
  if (!ts.isClassDeclaration(n) || n.name?.text !== "P2PManager") return;
  for (const m of n.members) {
    if (!ts.isMethodDeclaration(m) || !m.body || !ts.isIdentifier(m.name)) continue;
    const name = m.name.text;
    if (name === griff) {
      // Der Griff selbst: sein Ausweis geht an die eingefuehrte Pruefung, und
      // sonst wird er nur auf seine ART angesehen.
      const param = m.parameters[0] && ts.isIdentifier(m.parameters[0].name) ? m.parameters[0].name.text : "";
      const f = nurZumPruefen(m.body, (x) => ts.isIdentifier(x) && x.text === param && !(ts.isPropertyAccessExpression(x.parent) && x.parent.name === x));
      if (f.length) formFehler.push(`${name} (der Griff): der Ausweis wird ausserhalb der Pruefung benutzt (${f.join(", ")})`);
      let reicht = false;
      const suche = (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === PRUEFER) reicht = true;
        ts.forEachChild(n, suche);
      };
      suche(m.body);
      if (!reicht) formFehler.push(`${name} (der Griff): reicht den Ausweis nicht an ${PRUEFER} weiter`);
    }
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
warnPoint(formFehler.length === 0, `jeder Weg mit Ausweis prueft ihn als Erstes und benutzt ihn sonst nicht${formFehler.length ? " — " + formFehler.join(" | ") : ""}`);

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
// Seit 1825y gibt die reine Frage keinen Ausweis mehr. 1758m: der Lebenslauf hat
// keinen Live-Fanout mehr (er geht durch die Tuer); sein Ausweis kommt hier aus
// der Nachsende-Tuer, deren Rueckruf offen gehalten wird, bis der Abschnitt
// ihn nicht mehr braucht — so gilt er, wie vorher der Fanout-Ausweis galt.
let lebenslaufFreigeben;
const lebenslaufRaum = await new Promise((bekommen) => {
  void resendFromQueue({ kind: "group-timeline", roomId: RAUM, receipt: null, unackedBefore: 0, via: "queue" },
    (raum) => { bekommen(raum); return new Promise((fertig) => { lebenslaufFreigeben = fertig; }); });
});
const ziel = { roomId: RAUM, room: lebenslaufRaum };
ok(admitSendRoom(ziel.room, "probe", ["group-timeline"]) === RAUM, "Vorbedingung: die Nachsende-Tuer liefert einen Lebenslauf-Ausweis fuer die verdrahtete Leitung");
let r0 = rahmen.length;
// Der Text braucht einen Ausweis der Zeile `message` — der kommt aus der
// Nachsende-Tuer; der Ausweis oben gehoert zur Zeile `group-timeline`.
const textOk = await resendFromQueue({ kind: "message", roomId: RAUM, receipt: null, unackedBefore: 0, via: "queue" },
  (raum) => manager.send(raum, "hallo"));
ok(textOk === true && rahmen.length === r0 + 1, "ein Ausweis der Zeile `message`: der Text geht hinaus");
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

// ── 2b. Die fremde Sorte: ein GUELTIGER Ausweis fuer eine andere Zeile ─────
//
// Der Pruefer hat gemessen, dass ein Nachsende-Weg einen Live-Fanout der
// erlaubten Sorte `group-call` aufmachen und dessen Ausweise fuer etwas anderes
// benutzen konnte: es ging hinaus, und in der Karte stand „Kreis-Klingeln"
// ueber einer Sendung, die keine war (1825ag). Sichtbar unter falschem Namen
// ist fuer die Diagnose dasselbe wie unsichtbar (**P16**).
const klingelFanout = tuer.openDirectFanout("group-call", { fromDeviceId: ICH, anchors: [PEER] });
const fremdFuer = (methode) => (tabelle.get(methode) ?? []).includes("group-call") ? ziel.room : klingelFanout.targets[0].room;
const fremdDurch = [];
let fremdVersuche = 0;
const vorFremd = sendRoomRejections();
const rahmenVorFremd = rahmen.length;
for (const methode of einzel.keys()) {
  fremdVersuche++;
  const wert = fremdFuer(methode);
  let erg;
  try {
    erg = methode === "sendFile"
      ? await manager.sendFile(wert, "eA==", "x.bin", "application/octet-stream", "f-2")
      : methode === "sendTaskDiscussion"
        ? await manager.sendTaskDiscussion(wert, "kommentar", "tdm-4", "task-1", "Aufgabe")
        : await manager[methode](wert, dummy, "g1");
  } catch (e) { erg = `WIRFT ${e?.message}`; }
  if (erg !== false) fremdDurch.push(`${methode} -> ${erg}`);
}
for (const methode of gruppe) {
  fremdVersuche++;
  const wert = fremdFuer(methode);
  let erg;
  try {
    erg = await manager[methode]({ evt: dummy, groupId: "g1", msgId: "gm-2", text: "x", fileData: "eA==", fileName: "x", fileMime: "x", senderDeviceId: ICH, senderName: "I", perMemberRoomIds: [{ deviceId: PEER, room: wert }] });
  } catch (e) { erg = `WIRFT ${e?.message}`; }
  if (!Array.isArray(erg) || erg.length !== 1 || erg[0].delivered !== false) fremdDurch.push(`${methode} -> ${JSON.stringify(erg)}`);
}
ok(fremdVersuche === einzel.size + gruppe.size, `Anker: jeder Weg mit einer fremden Sorte versucht (${fremdVersuche})`);
ok(fremdDurch.length === 0, `kein Weg nimmt einen Ausweis einer fremden Zeile${fremdDurch.length ? " — " + fremdDurch.slice(0, 5).join(" | ") : ""}`);
ok(rahmen.length === rahmenVorFremd, `auch dabei kein Rahmen auf der Leitung (${rahmen.length - rahmenVorFremd} neu)`);
ok(sendRoomRejections() - vorFremd === fremdVersuche, `jede fremde Sorte ist als Abweisung gezaehlt (${sendRoomRejections() - vorFremd} von ${fremdVersuche})`);
klingelFanout.close();
lebenslaufFreigeben?.(true);

// Gegenprobe zum Nein: DERSELBE Aufbau sendet mit einem gueltigen Ausweis noch —
// die Leitung ist also nicht zwischendurch kaputtgegangen.
r0 = rahmen.length;
const nochDa = await resendFromQueue({ kind: "message", roomId: RAUM, receipt: null, unackedBefore: 0, via: "queue" },
  (raum) => manager.send(raum, "noch da"));
ok(nochDa === true && rahmen.length === r0 + 1, "Gegenprobe: danach sendet derselbe Aufbau mit Ausweis weiter");
void admitSendRoom;

// ── 4. Eine Abweisung steht in der Karte ───────────────────────────────────
//
// Bis 1825z war eine Abweisung nur in der Konsole zu sehen — und die faellt im
// Produktions-Bau ganz weg (gemessen am ausgelieferten Buendel, 1825ac).
// Draussen blieb also keine Spur, und in der Karte sah sie wie ein
// gewoehnlicher Fehlversuch aus. Jetzt schreibt der Riegel selbst eine Zeile.
{
  const { setProbeEnabled, clearProbe } = await import("../src/app/lib/diagnostics.ts");
  const schlafen = (ms) => new Promise((r) => setTimeout(r, ms));
  const karte = async () => {
    await schlafen(320); // der Mitschnitt schreibt gebuendelt (250 ms)
    const roh = localStorage.getItem("aregoland_diag_delivery");
    return (roh ? JSON.parse(roh) : []).map((e) => `${e.ev}  ${e.d ?? ""}`);
  };
  setProbeEnabled("delivery", true);
  clearProbe("delivery");
  const vorRahmen2 = rahmen.length;
  ok((await manager.send(RAUM, "mit rohem Raum")) === false, "Vorbedingung: der rohe Raum wird abgewiesen");
  const zeilen = await karte();
  ok(zeilen.some((l) => /abgewiesen/i.test(l) && l.includes("weg=send")),
     `die Abweisung steht in der Karte, mit dem Weg (${zeilen.length} Zeilen)`);
  ok(zeilen.every((l) => !l.includes(RAUM)), "…und ohne den Raum (Kennzahlen, keine Kennungen)");
  // Und bei einer fremden Sorte steht in der Zeile, WELCHE es war und welche
  // der Weg traegt — sonst hiesse „abgewiesen" nur „irgendetwas stimmte nicht".
  clearProbe("delivery");
  const fremdKlingel = tuer.openDirectFanout("group-call", { fromDeviceId: ICH, anchors: [PEER] });
  ok((await manager.sendPoll(fremdKlingel.targets[0].room, dummy)) === false, "Vorbedingung: der Klingel-Ausweis traegt keinen Kreis-Bereich");
  const fremdZeilen = await karte();
  ok(fremdZeilen.some((l) => l.includes("group-call") && l.includes("group-area")),
     `die Zeile nennt beide Zeilen — die des Ausweises und die des Wegs (${fremdZeilen[0] ?? "keine"})`);
  fremdKlingel.close();
  ok(rahmen.length === vorRahmen2, "…und gesendet wurde nichts");
  // Gegenprobe: eine angenommene Sendung schreibt KEINE Abweisung.
  clearProbe("delivery");
  ok((await resendFromQueue({ kind: "message", roomId: RAUM, receipt: null, unackedBefore: 0, via: "queue" },
    (raum) => manager.send(raum, "mit Ausweis"))) === true, "Vorbedingung: mit Ausweis geht es hinaus");
  const zeilen2 = await karte();
  ok(!zeilen2.some((l) => /abgewiesen/i.test(l)), `Gegenprobe: dort steht keine Abweisung (${zeilen2.length} Zeilen)`);
  setProbeEnabled("delivery", false);
}

// ── 5. Die Zuordnung gegen die AUFRUFSTELLEN, nicht gegen sich selbst ──────
//
// Teil 2b oben misst die Sorte GEGEN DIE TABELLE — ein falscher Eintrag darin
// ist fuer ihn per Definition richtig. Eine falsche Zeile wuerde aber eine
// rechtmaessige Sendung abweisen, die Schleife braeche ab, und beim Nutzer ist
// die Sonde AUS: niemand saehe es (**P16**, Entscheidung des CEO in 1825al).
// Darum hier die zweite Quelle: die echten Aufrufstellen. Fuer jede Stelle, an
// der eine Tuer, die Nachsende-Tuer oder ein Live-Fanout einen Sende-Weg ruft,
// muss die Zuordnung diese Zeile erlauben — und jeder Weg der Tabelle muss an
// mindestens einer solchen Stelle vorkommen.
function alleQuellen(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const q = join(dir, e);
    if (statSync(q).isDirectory()) { if (e !== "node_modules") alleQuellen(q, out); }
    else if (/\.(ts|tsx)$/.test(q)) out.push(q);
  }
  return out;
}
/** Der Text eines Aufrufs ab seiner oeffnenden Klammer bis zur passenden zu. */
function klammerText(text, start) {
  let tiefe = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "(") tiefe++;
    else if (text[i] === ")") { tiefe--; if (tiefe === 0) return text.slice(start, i + 1); }
  }
  return "";
}
const quellen = alleQuellen("src");
warnPoint(quellen.length > 500, `Vorbedingung: der Baum wird durchgegangen (${quellen.length} Dateien)`);
const paare = new Map(); // "zeile|weg" -> Datei
for (const f of quellen) {
  const text = readFileSync(f, "utf8");
  // Helfer wie `const bereich = (roomId) => ({ kind: 'group-area', … })`.
  const helfer = new Map([...text.matchAll(/const (\w+)\s*=\s*[^;]{0,200}?kind:\s*['"]([\w-]+)['"]/g)].map((m) => [m[1], m[2]]));
  for (const m of text.matchAll(/\b(resendFromQueue|deliver|openDirectFanout)\(/g)) {
    const ruf = klammerText(text, m.index + m[0].length - 1);
    if (!ruf) continue;
    const direkt = /^\(\s*['"]([\w-]+)['"]/.exec(ruf);
    const imObjekt = /kind:\s*['"]([\w-]+)['"]/.exec(ruf.slice(0, 200));
    const ueberHelfer = /^\(\s*(\w+)/.exec(ruf);
    const zeile = direkt?.[1] ?? imObjekt?.[1] ?? (ueberHelfer && helfer.get(ueberHelfer[1])) ?? null;
    const wege = new Set([...ruf.matchAll(/manager\.(send\w*)\(/g)].map((x) => x[1]));
    for (const w of wege) if (zeile) paare.set(`${zeile}|${w}`, f);
  }
}
warnPoint(paare.size >= 20, `Anker: die Aufrufstellen sind gefunden (${paare.size} Paare Zeile/Weg)`);
const falsch = [...paare.keys()].filter((k) => {
  const [zeile, weg] = k.split("|");
  return tabelle.has(weg) && !tabelle.get(weg).includes(zeile);
});
warnPoint(falsch.length === 0, `jede Aufrufstelle passt zur Zuordnung${falsch.length ? " — NEU: " + falsch.map((k) => `${k} (${paare.get(k)})`).join(", ") : ""}`);
// Jeder Weg der Tabelle kommt an einer Aufrufstelle vor — oder steht hier mit Grund.
const AUSNAHMEN = new Map([
  // Ihre Ausweise kommen aus dem Live-Fanout in `App.tsx` und reisen ueber
  // `groupCallRungRef` in den Auflegen-Zweig; das sieht keine Ableitung ohne
  // Datenfluss-Analyse. Statt dessen unten zweigeteilt belegt: statisch, dass
  // die App ihren Fanout als `group-call` aufmacht, und zur Laufzeit, dass
  // genau so ein Ausweis von beiden Wegen angenommen wird. Am Geraet gemessen
  // hat es der Pruefer (1825am: Klingeln und Abbruch je 2x true).
  ["sendGroupCallRing", "group-call"],
  ["sendGroupCallCancel", "group-call"],
  // 2943 (G MED 8): the call key takes its pass from a `group-call` fanout
  // per peer (`sendGroupCallKeyWithRetry`, App.tsx) — same data flow as above.
  ["sendGroupCallKey", "group-call"],
]);
const belegt = new Set([...paare.keys()].map((k) => k.split("|")[1]));
const unbelegt = [...tabelle.keys()].filter((w) => !belegt.has(w) && !AUSNAHMEN.has(w));
warnPoint(unbelegt.length === 0, `jeder Weg der Zuordnung steht an einer Aufrufstelle${unbelegt.length ? " — OHNE: " + unbelegt.join(", ") : ""}`);
const toteAusnahme = [...AUSNAHMEN.keys()].filter((w) => !tabelle.has(w) || belegt.has(w));
warnPoint(toteAusnahme.length === 0, `Gegenprobe: keine tote Ausnahme${toteAusnahme.length ? " — " + toteAusnahme.join(", ") : ""}`);
const appSrc = readFileSync("src/app/App.tsx", "utf8");
for (const [weg, zeile] of AUSNAHMEN) {
  warnPoint(new RegExp(`openDirectFanout\\(\\s*["']${zeile}["']`).test(appSrc), `${weg}: die App macht ihren Fanout als „${zeile}" auf`);
  warnPoint((tabelle.get(weg) ?? []).join(",") === zeile, `${weg}: die Zuordnung nennt genau diese Zeile`);
}
{
  // Und zur Laufzeit: ein Ausweis dieses Fanouts wird von beiden Wegen genommen.
  const f = tuer.openDirectFanout("group-call", { fromDeviceId: ICH, anchors: [PEER] });
  const r0 = rahmen.length;
  const ring = await manager.sendGroupCallRing(f.targets[0].room, { _t: "group_call_ring", callSpaceId: "cs-1", senderDeviceId: ICH });
  const ab = await manager.sendGroupCallCancel(f.targets[0].room, { _t: "group_call_cancel", callSpaceId: "cs-1", senderDeviceId: ICH });
  ok(ring === true && ab === true && rahmen.length === r0 + 2, `Klingeln und Abbruch nehmen den Ausweis ihres Fanouts (${ring}/${ab}, ${rahmen.length - r0} Rahmen)`);
  f.close();
}

// ── 6. Die Wiederholungen OHNE Zeile — die Liste altert nicht ──────────────
//
// Der Ausweg aus **P5**: was keine Zeile hat, meldet nicht. Die Aufzaehlung
// stand in Card 0.68, wurde von Hand gepflegt und war um vier Wege veraltet
// (Befund des Pruefers, 1825an). Jetzt steht sie im Code und wird hier aus den
// Nachsende-Bloecken abgeleitet: Flush-Ketten und Delta-Nachlieferer.
//
// 1817: UND ZWAR AUS DEM GANZEN BAUM, nicht aus vier von Hand gepflegten
// Pfaden. Bis hierher stand die Liste der Module hier als Array — derselbe
// Fehler eine Ebene hoeher als der, den dieser Block fangen soll: ein
// Nachsende-Lauf in einem NEUEN Modul machte den Halt nicht rot, er schaute nur
// woanders hin. Gemessen findet die baumweite Ableitung heute genau dieselben
// Dateien; der Unterschied zeigt sich erst morgen, und genau dann soll er sich
// zeigen. Die vier bekannten stehen als ANKER daneben: verschwindet eine aus
// der Ableitung, ist die Ableitung kaputt und nicht der Baum sauber.
{
  const ANKER_MODULE = [
    "src/app/hooks/use-p2p-handlers.ts",
    "src/app/lib/calendar-invitations.ts",
    "src/app/lib/task-invitations.ts",
    "src/app/lib/contact-delivery.ts",
  ];
  const NACHSENDE_MODULE = alleQuellen("src").filter((f) => {
    const t = readFileSync(f, "utf8");
    return /(?:async function|function|const)\s+\w*(?:[Ff]lush|[Rr]ebuild)\w*\s*[=(]/.test(t)
      || /registerContactRebuilder\(/.test(t);
  });
  for (const a of ANKER_MODULE) {
    warnPoint(NACHSENDE_MODULE.includes(a), `Anker: die Ableitung findet ${a.split("/").pop()}`);
  }
  const blockText = (text, ab) => {
    const start = text.indexOf("{", ab);
    if (start < 0) return "";
    let tiefe = 0;
    for (let i = start; i < text.length; i++) {
      if (text[i] === "{") tiefe++;
      else if (text[i] === "}") { tiefe--; if (tiefe === 0) return text.slice(start, i + 1); }
    }
    return "";
  };
  const ohneZeile = new Set();
  const mitZeile = new Set();
  let bloecke = 0;
  for (const f of NACHSENDE_MODULE) {
    const text = readFileSync(f, "utf8");
    const stellen = [
      ...text.matchAll(/(?:async function|function|const)\s+(\w*(?:[Ff]lush|[Rr]ebuild)\w*)\s*[=(]/g),
      ...text.matchAll(/registerContactRebuilder\(/g),
    ];
    for (const m of stellen) {
      const b = blockText(text, m.index + m[0].length - 1);
      if (!b) continue;
      bloecke++;
      for (const x of b.matchAll(/manager\.(send\w*)\(/g)) (tabelle.has(x[1]) ? mitZeile : ohneZeile).add(x[1]);
    }
  }
  warnPoint(bloecke >= 40, `Anker: die Nachsende-Bloecke sind gefunden (${bloecke})`);
  warnPoint(mitZeile.size >= 20, `Anker: darin stehen die Wege MIT Zeile (${mitZeile.size}) — sonst hiesse die Liste unten nichts`);
  const { RESEND_WAYS_WITHOUT_ROW } = await import("../src/app/lib/delivery-resend.ts");
  const liste = new Set(RESEND_WAYS_WITHOUT_ROW);
  const fehlt = [...ohneZeile].filter((w) => !liste.has(w)).sort();
  const zuviel = [...liste].filter((w) => !ohneZeile.has(w)).sort();
  warnPoint(fehlt.length === 0, `jede Wiederholung ohne Zeile steht in der Liste${fehlt.length ? " — FEHLT: " + fehlt.join(", ") : ""}`);
  warnPoint(zuviel.length === 0, `…und nichts steht darin, was es nicht mehr gibt${zuviel.length ? " — TOT: " + zuviel.join(", ") : ""}`);
  warnPoint(ohneZeile.size >= 30, `Anker: die Ableitung findet die Wege ohne Zeile (${ohneZeile.size})`);
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
