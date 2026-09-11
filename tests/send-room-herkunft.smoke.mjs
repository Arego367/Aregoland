// Die Herkunft der Sende-Marke — mit dem Uebersetzer gelesen, nicht mit einem
// Suchmuster (Deckblatt 1825, Schritte D und J, Card 0.68).
//
// DER ANLASS. Die Sende-Wege des P2PManager, die zu einer Zeile der
// Zustell-Tabelle gehoeren, nehmen einen `SendRoom`. Den gibt es nur aus der
// Zustell-Tuer und — fuers Nachsenden — aus der Nachsende-Tuer
// (`resendFromQueue`), die jede Wiederholung an die Diagnose meldet. Card 0.68
// sagte: wer an ihr vorbei will, uebersetzt nicht oder macht das Gate rot. Der
// Pruefer hat gemessen, dass das nicht stimmte (1825j): `roomId as any`, ein
// `// @ts-expect-error` ueber dem rohen Raum und der Winkel-Cast
// `<SendRoom>roomId` liessen tsc, eslint und `send-room-riegel.smoke.mjs` gruen —
// der suchte nur nach der Schreibweise `as SendRoom`.
//
// DIESER LAUF HAENGT DEN RIEGEL AN DIE STELLE, AN DER DIE MARKE VERLANGT WIRD,
// NICHT AN EINE SCHREIBWEISE. Er baut das TypeScript-Programm aus `tsconfig.json`
// und geht jede Stelle durch, an der der Uebersetzer eine Marke ERWARTET
// (Argument, Eigenschaft, Variable, Rueckgabe, deren erwarteter Typ die Marke
// traegt). Dort darf nur ankommen, was selbst eine Marke IST — ohne Umweg:
//
//   A  keine Typ-Behauptung an der Stelle selbst (`as …`, `<…>x`, `x!`);
//   B  kein `any` (auch nicht aus einer Variablen oder `JSON.parse`);
//   C  ein Typ, der die Erwartung wirklich erfuellt — sonst hat ihn nur ein
//      `@ts-expect-error`/`@ts-ignore` durch den Uebersetzer gebracht;
//
// und dazu im ganzen Baum:
//
//   D  keine Typ-Behauptung, deren Ziel die Marke irgendwo traegt (auch tief:
//      `JSON.parse(raw) as Eintrag`, wenn `Eintrag` einen `SendRoom` hat) —
//      ausser in den zwei Dateien, die sie setzen duerfen.
//
// Die zwei Dateien, die die Marke setzen, sind die Zustell-Tuer
// (`delivery-pipeline.ts`) und der Erzeuger (`send-room.ts`); wer den Erzeuger
// ruft, haelt `send-room-riegel.smoke.mjs` fest (nur die Nachsende-Tuer).
//
// WAS STRUKTURELL DURCHKOMMT — benannt, und so auch in Card 0.68:
//
//  * Eine generische Funktion, die auf ihren Typ-Parameter behauptet
//    (`<T>(x: unknown) => x as T`), liefert bei `<SendRoom>` eine Marke, ohne dass
//    an der Aufruf-Stelle eine Behauptung steht. Der Uebersetzer kann eine
//    solche Funktion nicht von einer ehrlichen unterscheiden, und im Baum gibt
//    es sie (Lade-Helfer, die `JSON.parse(raw) as T` zurueckgeben). Wer so eine
//    fuer die Marke schreibt, hat den Riegel absichtlich ausgehebelt.
//  * Eine echte Marke, die jemand aufhebt und spaeter wiederbenutzt (ein
//    `DeliveryTarget` aus einer frueheren Zustellung im Speicher). Das ist eine
//    richtige Marke; ob ihr Einsatz eine neue Zustellung oder ein Nachsenden
//    ist, sieht kein Typ. Eine Warteschlange, die ueber einen Neustart haelt,
//    kann das nicht: ihr Eintrag kommt als Text aus dem Speicher zurueck, und
//    ihn als markiert zu lesen, faengt D.
//
// WIE VERLAESSLICH — gemessen gegen `d2862103` (origin/main) plus diesen Umbau.
// Heil: 122 Stellen, an denen die Marke verlangt wird, 26 davon aus dem
// Rueckruf der Nachsende-Tuer, 0 Verstoesse. Dauer um 40 s (hier 42–47 s).
//
//   hier, Node v22.22.1:        heil GRUEN
//   Gate-Maschine, v22.23.2
//   (einzeln, eigene Buehne):   heil 3 von 3 GRUEN  ·  J1 3 von 3 ROT
//
// JEDER MUTANT, je 3 Laeufe, Stelle `flushPendingPoll` in `use-p2p-handlers.ts`
// statt `resendFromQueue(bereich(roomId), (raum) => manager.sendPoll(raum, …))`.
// Alle sterben am EINEN Halt „keine Sende-Marke aus …"; welche Regel griff,
// sagt der Buchstabe der ersten Meldung:
//
//   J1  `manager.sendPoll(roomId as any, …)`              3/3 rot  A (Behauptung, wo die Marke verlangt wird)
//   J2  `// @ts-expect-error <Begruendung>` + roher Raum  3/3 rot  C (string erfuellt die Marke nicht)
//   J3  `<SendRoom>roomId` (Winkel-Cast)                  3/3 rot  A
//   J11 `// @ts-ignore` + roher Raum                      3/3 rot  C
//   J6  `const r = roomId as any; sendPoll(r, …)`          3/3 rot  B (`any`, wo die Marke verlangt wird)
//   J7  `const f = manager.sendPoll.bind(manager); const r: any = roomId; f(r, …)`
//                                                         3/3 rot  B
//   J8  `const r: SendRoom = roomId as any; sendPoll(r, …)`
//                                                         3/3 rot  A
//   J9  `JSON.parse(…) as { roomId: SendRoom }`, dann `.roomId`
//                                                         3/3 rot  D (Behauptung auf einen Typ mit Marke)
//   J5  `roomId as unknown as SendRoom` (Gegenprobe)      3/3 rot  A — und `send-room-riegel.smoke.mjs` 3/3 rot
//   J4  `sendRoomForReplay(roomId)` (Gegenprobe)          hier 0/3 — der Erzeuger liefert eine ECHTE
//                                                         Marke; ihn ausserhalb der Nachsende-Tuer zu
//                                                         rufen, faengt `send-room-riegel.smoke.mjs` (3/3 rot)
//   J10 `const lade = <T,>(x: unknown): T => x as T; sendPoll(lade<SendRoom>(roomId), …)`
//                                                         0/3 rot  GEHT DURCH — der strukturelle Rest aus
//                                                         dem Kopf oben, gemessen statt behauptet
//   JG  das Symbol der Marke umbenannt (`SEND_ROOM_MARKE` -> `MARKE_DES_RAUMS`)
//                                                         0/3 rot  GRUEN GEBLIEBEN, wie es sein muss —
//                                                         der Lauf findet die Marke an ihrer Datei, nicht
//                                                         an ihrem Namen
//
// DIE DREI ANKER HABEN KEINEN EIGENEN MUTANTEN: sie werden nur rot, wenn der Baum
// die Marke nicht mehr verlangt oder die Nachsende-Tuer nicht mehr benutzt —
// dann sagt `tsc` es frueher. Sie stehen da, damit „0 Verstoesse" nicht auch
// „nichts durchsucht" heissen kann (1375, 1812).
//
// Laeuft als:  node tests/send-room-herkunft.smoke.mjs   (im Gate ueber tsx, wie die Nachbarn)

import ts from "typescript";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rel = (f) => path.relative(ROOT, f).split(path.sep).join("/");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

// Wer die Marke setzen darf — sonst niemand.
const DARF_SETZEN = new Set(["src/app/lib/delivery-pipeline.ts", "src/app/lib/send-room.ts"]);

const cfg = ts.readConfigFile(path.join(ROOT, "tsconfig.json"), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, ROOT);
const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
const checker = program.getTypeChecker();

// ── Die Marke selbst, aus ihrer Deklaration gelesen ─────────────────────────
const sendRoomFile = program.getSourceFile(path.join(ROOT, "src/app/lib/send-room.ts"));
let marke = null;
ts.forEachChild(sendRoomFile, (n) => {
  if (ts.isTypeAliasDeclaration(n) && n.name.text === "SendRoom") marke = checker.getTypeAtLocation(n.name);
});
ok(!!marke, "Vorbedingung: der Typ `SendRoom` ist gefunden");
// Die Marke ist eine Eigenschaft mit einem eindeutigen Symbol als Schluessel.
// Gesucht ist die, die in `send-room.ts` deklariert ist — ein String bringt
// eigene Symbol-Eigenschaften mit (`Symbol.iterator`), die sind es nicht.
const markenProp = marke?.getProperties().find((p) =>
  (p.declarations ?? []).some((d) => rel(d.getSourceFile().fileName) === "src/app/lib/send-room.ts"));
ok(!!markenProp, `Vorbedingung: die Marke traegt ihre Symbol-Eigenschaft (${markenProp?.escapedName})`);
const stringTyp = checker.getStringType();

/** Traegt dieser Typ die Marke — selbst, in einem Mitglied, oder (tief) in einer Eigenschaft? */
const markenCache = new Map();
function traegtMarke(t, tiefe = 0, gesehen = new Set()) {
  if (!t) return false;
  if (tiefe === 0 && markenCache.has(t)) return markenCache.get(t);
  const r = traegtMarkeRoh(t, tiefe, gesehen);
  if (tiefe === 0) markenCache.set(t, r);
  return r;
}
function traegtMarkeRoh(t, tiefe, gesehen) {
  if (tiefe > 4 || gesehen.has(t)) return false;
  if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.StringLike
    | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.Void | ts.TypeFlags.Undefined
    | ts.TypeFlags.Null | ts.TypeFlags.TypeParameter)) return false;
  gesehen.add(t);
  // `getProperty(name)` findet eine Symbol-Eigenschaft nicht; verglichen wird
  // darum ueber den Namen der gesammelten Eigenschaften.
  if (t.getProperties && t.getProperties().some((p) => p.escapedName === markenProp.escapedName)) return true;
  if (t.isUnionOrIntersection()) return t.types.some((m) => traegtMarke(m, tiefe, gesehen));
  if (tiefe >= 1 && (t.flags & ts.TypeFlags.Object) === 0) return false;
  const args = checker.getTypeArguments?.(t) ?? [];
  if (args.some((a) => traegtMarke(a, tiefe + 1, gesehen))) return true;
  if ((t.flags & ts.TypeFlags.Object) !== 0) {
    for (const p of t.getProperties()) {
      const decl = p.valueDeclaration ?? p.declarations?.[0];
      if (!decl) continue;
      // Nur eigene Quelltexte — Bibliotheks-Typen (DOM, React) tragen keine Marke.
      if (!decl.getSourceFile().fileName.includes("/src/")) continue;
      if (traegtMarke(checker.getTypeOfSymbolAtLocation(p, decl), tiefe + 1, gesehen)) return true;
    }
  }
  return false;
}

/** Verlangt dieser erwartete Typ unmittelbar die Marke (ein roher String reicht nicht)? */
function verlangtMarke(erwartet) {
  if (!erwartet) return false;
  if (erwartet.flags & ts.TypeFlags.Any) return false;
  return traegtMarke(erwartet) && !checker.isTypeAssignableTo(stringTyp, erwartet);
}

const ohneKlammern = (n) => {
  while (ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression?.(n)) n = n.expression;
  return n;
};
const istBehauptung = (n) => ts.isAsExpression(n) || ts.isTypeAssertionExpression(n) || ts.isNonNullExpression(n);

const verstoesse = [];
let senken = 0;
let senkenAusNachsendeTuer = 0;
let behauptungenAufMarke = 0;

function stelle(n) {
  const sf = n.getSourceFile();
  const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
  return `${rel(sf.fileName)}:${line + 1}`;
}

/** Ist `n` der Parameter eines Rueckrufs, der an `resendFromQueue` geht? (Nur zum Zaehlen.) */
function ausNachsendeTuer(n) {
  if (!ts.isIdentifier(n)) return false;
  const sym = checker.getSymbolAtLocation(n);
  const decl = sym?.valueDeclaration;
  if (!decl || !ts.isParameter(decl)) return false;
  const fn = decl.parent;
  const call = fn?.parent;
  return !!call && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === "resendFromQueue";
}

function pruefeSenke(ausdruck) {
  const e = ohneKlammern(ausdruck);
  const erwartet = checker.getContextualType(ausdruck);
  if (!erwartet || !traegtMarke(erwartet)) return;
  const datei = rel(e.getSourceFile().fileName);
  const direkt = verlangtMarke(erwartet);
  if (direkt) senken++;
  if (direkt && ausNachsendeTuer(e)) senkenAusNachsendeTuer++;
  if (DARF_SETZEN.has(datei)) return;
  const typ = checker.getTypeAtLocation(e);
  if (direkt && istBehauptung(e)) verstoesse.push(`A ${stelle(e)}: Typ-Behauptung dort, wo die Marke verlangt wird`);
  else if (typ.flags & ts.TypeFlags.Any) verstoesse.push(`B ${stelle(e)}: \`any\` dort, wo die Marke verlangt wird`);
  else if (!checker.isTypeAssignableTo(typ, erwartet)) verstoesse.push(`C ${stelle(e)}: ${checker.typeToString(typ)} erfuellt die Marke nicht (nur eine Unterdrueckung laesst das durch)`);
  // In ein Objekt oder eine Liste hinein: dort sitzt die Marke oft eine Ebene
  // tiefer (`perMemberRoomIds: [{ deviceId, roomId }]`).
  else if (ts.isObjectLiteralExpression(e)) {
    for (const p of e.properties) {
      if (ts.isPropertyAssignment(p)) pruefeSenke(p.initializer);
      else if (ts.isShorthandPropertyAssignment(p)) pruefeSenke(p.name);
    }
  } else if (ts.isArrayLiteralExpression(e)) e.elements.forEach(pruefeSenke);
}

// ── Welche Aufrufe ueberhaupt eine Marke verlangen koennen ──────────────────
//
// Den erwarteten Typ JEDES Arguments im Baum zu erfragen hiesse, den Baum ganz
// durchzupruefen (gemessen: 67 s). Gefragt wird darum nur bei Aufrufen von
// Funktionen, deren Parameter die Marke tragen — und welche das sind, liest der
// Lauf aus den Deklarationen, nicht aus einer Liste hier: jede Funktion und
// Methode in einer Datei, die `SendRoom` oder `DeliveryTarget` nennt, deren
// Parameter-Typ die Marke traegt. Eine neue solche Funktion ist damit von
// selbst dabei, sobald ihre Datei den Typ nennt — und das muss sie, um ihn zu
// verlangen.
const MARKEN_FUNKTIONEN = new Set();
for (const sf of program.getSourceFiles()) {
  if (sf.isDeclarationFile || !rel(sf.fileName).startsWith("src/")) continue;
  if (!/\b(SendRoom|DeliveryTarget|DeliveryWire)\b/.test(sf.text)) continue;
  const visit = (n) => {
    if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isMethodSignature(n) || ts.isPropertySignature(n)
      || ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n)) && n.name && ts.isIdentifier(n.name)) {
      const typ = checker.getTypeAtLocation(n.name);
      for (const sig of typ.getCallSignatures()) {
        if (sig.getParameters().some((p) => traegtMarke(checker.getTypeOfSymbolAtLocation(p, n)))) {
          MARKEN_FUNKTIONEN.add(n.name.text);
          break;
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
ok(MARKEN_FUNKTIONEN.has("sendPoll") && MARKEN_FUNKTIONEN.has("sendCalendarInvite") && MARKEN_FUNKTIONEN.has("sendGroupText"),
   `Vorbedingung: die Funktionen mit markiertem Parameter sind gefunden (${MARKEN_FUNKTIONEN.size}, darunter sendPoll, sendCalendarInvite, sendGroupText)`);

const aufrufName = (call) => {
  const c = call.expression;
  return ts.isPropertyAccessExpression(c) ? c.name.text : ts.isIdentifier(c) ? c.text : null;
};

for (const sf of program.getSourceFiles()) {
  if (sf.isDeclarationFile || !rel(sf.fileName).startsWith("src/")) continue;
  const datei = rel(sf.fileName);
  // Zeilen direkt unter einer Unterdrueckung: dort kann ein roher Raum stehen,
  // den der Uebersetzer abweist und nur die Direktive durchlaesst.
  const unterdrueckt = new Set();
  for (const m of sf.text.matchAll(/@ts-(expect-error|ignore)\b/g)) {
    unterdrueckt.add(sf.getLineAndCharacterOfPosition(m.index).line + 1);
  }
  const zeileVon = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line;
  const visit = (n) => {
    // 1. Argumente eines Aufrufs, dessen Ziel die Marke verlangt.
    if (ts.isCallExpression(n) && MARKEN_FUNKTIONEN.has(aufrufName(n) ?? "")) n.arguments.forEach(pruefeSenke);
    // 1b. Jeder andere Aufruf — das Ziel kann eine Funktion unter anderem Namen
    //     sein (`const f = manager.sendPoll.bind(manager)`). Dort wird nur ein
    //     Argument vom Typ `any` gefragt, wohin es geht: Behauptungen fangen 5,
    //     Unterdrueckungen 4, und alles andere muss ohnehin eine echte Marke sein.
    else if (ts.isCallExpression(n)) {
      for (const arg of n.arguments) {
        const e = ohneKlammern(arg);
        if (!(ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e))) continue;
        if (checker.getTypeAtLocation(e).flags & ts.TypeFlags.Any) pruefeSenke(arg);
      }
    }
    // 2. Variablen, Eigenschaften und Parameter mit ausgeschriebenem Typ, der die Marke traegt.
    else if ((ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n) || ts.isParameter(n)) && n.type && n.initializer
      && traegtMarke(checker.getTypeFromTypeNode(n.type))) pruefeSenke(n.initializer);
    // 3. Rueckgaben einer Funktion mit ausgeschriebenem Rueckgabe-Typ, der die Marke traegt.
    else if (ts.isReturnStatement(n) && n.expression) {
      const fn = ts.findAncestor(n, ts.isFunctionLike);
      if (fn?.type && traegtMarke(checker.getTypeFromTypeNode(fn.type))) pruefeSenke(n.expression);
    }
    // 4. Hinter einer Unterdrueckung: jede Stelle dort, egal wohin sie geht.
    if (unterdrueckt.has(zeileVon(n)) && (ts.isCallExpression(n) || ts.isVariableDeclaration(n) || ts.isBinaryExpression(n))) {
      if (ts.isCallExpression(n)) n.arguments.forEach(pruefeSenke);
      else if (ts.isVariableDeclaration(n) && n.initializer) pruefeSenke(n.initializer);
      else if (n.operatorToken?.kind === ts.SyntaxKind.EqualsToken) pruefeSenke(n.right);
    }
    // 5. Jede Typ-Behauptung: A, wenn dort die Marke verlangt wird; D, wenn ihr
    //    Ziel die Marke traegt.
    if ((ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) && !DARF_SETZEN.has(datei)) {
      const ziel = checker.getTypeFromTypeNode(n.type);
      if (traegtMarke(ziel)) {
        behauptungenAufMarke++;
        verstoesse.push(`D ${stelle(n)}: Typ-Behauptung auf einen Typ mit Marke (${n.type.getText()})`);
      } else {
        let aussen = n;
        while (ts.isParenthesizedExpression(aussen.parent)) aussen = aussen.parent;
        if (verlangtMarke(checker.getContextualType(aussen))) verstoesse.push(`A ${stelle(n)}: Typ-Behauptung dort, wo die Marke verlangt wird`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// ── Die Anker: der Lauf hat wirklich etwas durchsucht ───────────────────────
// Ohne sie hiesse „0 Verstoesse" auch dann alles gut, wenn die Suche nichts
// gefunden haette (1375). Harte Zahlen, nicht gegen dieselbe Menge gezaehlt
// (1812): heute sind es rund 50 Stellen, die die Marke verlangen, und gut 20
// davon bekommen sie aus dem Rueckruf der Nachsende-Tuer.
ok(senken >= 30, `Anker: Stellen gefunden, an denen die Marke verlangt wird (${senken})`);
ok(senkenAusNachsendeTuer >= 15, `Anker: davon bekommen sie viele aus dem Rueckruf der Nachsende-Tuer (${senkenAusNachsendeTuer})`);

for (const v of verstoesse) console.error("  ", v);
ok(verstoesse.length === 0,
   `keine Sende-Marke aus einer Behauptung, aus \`any\` oder hinter einer Unterdrueckung (${verstoesse.length} Verstoesse)`);

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
