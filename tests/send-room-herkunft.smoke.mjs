// Die Herkunft des Sende-Ausweises — mit dem Uebersetzer gelesen, als
// FRUEHWARNUNG (Deckblatt 1825, Schritte D, J und P, Card 0.68).
//
// DER RIEGEL IST SEIT 1825p DER WERT, NICHT DIESER LAUF. Die Sende-Wege des
// P2PManager, die zu einer Zeile gehoeren, senden nur mit einem Ausweis aus dem
// Register von `send-room.ts`; ein String, ein Cast, ein zurueckgelesener
// Eintrag ist keiner, und der Weg sendet nicht (`send-room-ausweis.smoke.mjs`).
// Bis dahin war dieser Lauf der Riegel — und der Pruefer hat drei Formen
// gemessen, die an ihm vorbei sendeten: ein generischer Helfer `<T>(x) => x as
// T`, ein Eintrag ueber `readLocalList<T>` und ein Sende-Weg ohne Marke
// (`sendTaskDiscussion`) (1825r). Ein Typ laesst sich immer behaupten.
//
// WOZU ER BLEIBT. Eine Behauptung, wo der Ausweis verlangt wird, uebersetzt —
// und sendet dann zur Laufzeit NIE. An einer Tuer-Leitung hiesse das: das erste
// Senden scheitert jedes Mal still, der Eintrag wird vorgemerkt und kommt erst
// ueber die Nachsende-Tuer an. Nichts ginge verloren, aber jede Zustellung
// dieser Sorte liefe verspaetet, und kein Pruefer mit nachgebautem Manager
// saehe es. Dieser Lauf sagt es beim Bauen, mit Datei und Zeile.
//
// Er baut das TypeScript-Programm aus `tsconfig.json` und geht jede Stelle
// durch, an der der Uebersetzer einen Ausweis ERWARTET (Argument, Eigenschaft,
// Variable, Rueckgabe). Dort darf nur ankommen, was selbst einer IST:
//
//   A  keine Typ-Behauptung an der Stelle selbst (`as …`, `<…>x`, `x!`);
//   B  kein `any` (auch nicht aus einer Variablen oder `JSON.parse`);
//   C  ein Typ, der die Erwartung wirklich erfuellt — sonst hat ihn nur ein
//      `@ts-expect-error`/`@ts-ignore` durch den Uebersetzer gebracht;
//
// und dazu im ganzen Baum:
//
//   D  keine Typ-Behauptung, deren Ziel den Ausweis irgendwo traegt (auch tief:
//      `JSON.parse(raw) as Eintrag`, wenn `Eintrag` einen `SendRoom` hat) —
//      ausser in `send-room.ts`, wo er entsteht.
//
// Was er nicht sieht (die generische Behauptung, der aufgehobene Ausweis),
// faengt der Wert zur Laufzeit; das steht im Kopf von `send-room.ts`.
//
// WIE VERLAESSLICH — gemessen gegen `50866bcb` plus den Umbau aus 1825p.
// Heil: 106 Stellen, an denen der Ausweis verlangt wird, 28 davon aus dem
// Rueckruf der Nachsende-Tuer, 0 Verstoesse. Dauer um 40 s.
//
// KOSTEN (2586). Bis dahin fragte der Lauf fuer jedes Argument jedes Aufrufs im
// Baum den Typ ab, um ein `any` auf dem Weg in eine umbenannte Sende-Funktion zu
// finden — 78.6 CPU-s je Lauf, unter Last traf das die Frist (exit 124). Seitdem
// verfolgt er die Umbenennungen am Quelltext (unten, „unter anderem Namen") und
// prueft deren Aufrufe ganz: 51.5 CPU-s, gleiches Ergebnis am Baum. Der Rest ist
// das TypeScript-Programm selbst (22 s) und die Suche nach den Funktionen (10 s).
// Gegen je einen Mutanten (`any` aus `JSON.parse` in eine umbenannte `sendPoll`):
//
//   `.bind`, Eigenschaft `{ los: … }`, Rueckruf-Parameter, `m["sendPoll"]`  vorher rot, nachher rot
//   `const { sendPoll: f } = m; f(…)` und `m.sendPoll.call(m, …)`           nachher rot
//   destrukturiert und `.call`                                              vorher GRUEN, nachher rot
//
//   hier, Node v22.22.1:        heil GRUEN
//   Gate-Maschine, v22.23.2
//   (einzeln, eigene Buehne):   heil 3 von 3 GRUEN
//
// MUTANTEN, je 3 Laeufe:
//
//   A15 Poll-Flush: `manager.sendPoll(roomId as any, …)` (J1)       3/3 rot
//   A11 Termin-Flush: `sendCalendarInvite(roomId as never, …)`      3/3 rot
//   A12 Text-Flush: `sendTaskDiscussion(roomId as never, …)` (M8)    3/3 rot
//   A11b Termin-Flush ueber `<T>(x) => x as T` (M6)                  0/3 rot  GEHT HIER DURCH — in
//                                                                   `delivery-diag.smoke.mjs` 3/3 rot,
//                                                                   dort fragt der Nachbau das Register
//   A13 Poll-Flush ueber `readLocalList<{ roomId: … }>` (M7)         0/3 rot  GEHT HIER DURCH — der Hook
//   A14 Poll-Flush ueber `<T>(x) => x as T` (M6)                     0/3 rot  laeuft in Node nicht; der
//                                                                   Manager weist beide zur Laufzeit ab
//                                                                   (`send-room-ausweis.smoke.mjs`)
//   G1  Pruefung, Aussteller, Parameter durchgehend umbenannt       0/3 rot  GRUEN GEBLIEBEN, wie es sein muss
//
// AUS DER ZEIT, ALS DIESER LAUF DER RIEGEL WAR (gegen `d2862103`): die
// Umgehungen aus 1825j — `@ts-expect-error`, `@ts-ignore`, Winkel-Cast, `any`
// ueber eine Variable oder eine umbenannte Methode, eine Behauptung auf ein
// Objekt mit Marke — waren je 3/3 rot; das Symbol der Marke umzubenennen
// blieb gruen. An den vier Regeln hat sich seitdem nichts geaendert.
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
// Seit 1825p entsteht der Ausweis nur noch in `send-room.ts` (`issue`); die Tuer
// ruft ihn dort ab und behauptet nichts mehr.
const DARF_SETZEN = new Set(["src/app/lib/send-room.ts"]);

const cfg = ts.readConfigFile(path.join(ROOT, "tsconfig.json"), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, ROOT);
const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
const checker = program.getTypeChecker();

// ── Die Marke selbst, aus ihrer Deklaration gelesen ─────────────────────────
const sendRoomFile = program.getSourceFile(path.join(ROOT, "src/app/lib/send-room.ts"));
let marke = null;
ts.forEachChild(sendRoomFile, (n) => {
  // Seit 1825p ein Interface (Ausweis-Objekt), vorher ein Typ-Alias auf `string`.
  if ((ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) && n.name.text === "SendRoom") marke = checker.getTypeAtLocation(n.name);
});
ok(!!marke, "Vorbedingung: der Typ `SendRoom` ist gefunden");
// Die Marke ist eine Eigenschaft mit einem eindeutigen Symbol als Schluessel.
// Gesucht ist die, die in `send-room.ts` deklariert ist UND einen Symbol-Namen
// traegt (`__@…`) — ein String bringt eigene Symbol-Eigenschaften mit
// (`Symbol.iterator`), und das Ausweis-Objekt hat daneben `roomId`.
const markenProp = marke?.getProperties().find((p) =>
  String(p.escapedName).startsWith("__@") &&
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

function pruefeSenke(ausdruck, erwartet = checker.getContextualType(ausdruck)) {
  const e = ohneKlammern(ausdruck);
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
  } else if (ts.isArrayLiteralExpression(e)) e.elements.forEach((a) => pruefeSenke(a));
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
const MARKEN_DEKLARATIONEN = new Set();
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
          MARKEN_DEKLARATIONEN.add(n);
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

/** Der Name, unter dem ein Ausdruck eine Funktion nennt: `f`, `a.f`, `a["f"]`. */
const nameVon = (e) => ts.isIdentifier(e) ? e.text
  : ts.isPropertyAccessExpression(e) ? e.name.text
  : ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression) ? e.argumentExpression.text
  : null;

// ── Dieselben Funktionen unter anderem Namen ────────────────────────────────
//
// Eine Funktion mit markiertem Parameter kann unter anderem Namen aufgerufen
// werden: `const f = manager.sendPoll.bind(manager)`, `const { sendPoll: f } =
// manager`, `{ los: manager.sendPoll }`, als Rueckgabe (`() => manager.sendPoll`)
// oder als Argument in einen Parameter hinein (`lauf(manager.sendPoll)`). Jede
// solche Ablage kommt zu den Deklarationen; ihre Aufrufe prueft Schritt 1 dann
// ganz, wie die der Funktion selbst.
//
// Gelesen wird das am Quelltext, bis sich nichts mehr aendert — nicht ueber den
// Typ jedes Arguments im Baum: das waren 30 der 76 CPU-s des Laufs (2586). Den
// Uebersetzer fragt nur eine Stelle, deren Name passt: worauf sie zeigt, und bei
// einem Argument, in welchen Parameter es geht. Namen allein reichen nicht —
// `prefix`, `send` und `held` heissen im Baum auch vieles andere.
const UMBENANNT = new Set();
const NAMEN = new Set(MARKEN_FUNKTIONEN);
/** Zeigt dieser Ausdruck (`f`, `a.f`, `a["f"]`) auf eine der Funktionen oder eine ihrer Ablagen? */
function zeigtAufMarke(e) {
  const name = nameVon(e);
  if (!name || !NAMEN.has(name)) return false;
  const ort = ts.isPropertyAccessExpression(e) ? e.name : ts.isElementAccessExpression(e) ? e.argumentExpression : e;
  let sym = ts.isShorthandPropertyAssignment(ort.parent) ? checker.getShorthandAssignmentValueSymbol(ort.parent) : checker.getSymbolAtLocation(ort);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  // Eine Vereinigung (`a: A | B`) liefert ein zusammengesetztes Symbol; es zaehlt,
  // wenn eine seiner Deklarationen dazugehoert.
  return (sym?.declarations ?? []).some((d) => MARKEN_DEKLARATIONEN.has(d) || UMBENANNT.has(d));
}
/** Das, was ein Aufruf aufruft — durch `f.call(…)`/`f.apply(…)` und `g()(…)` hindurch. */
function aufrufZiel(call) {
  const c = ohneKlammern(call.expression);
  if (ts.isPropertyAccessExpression(c) && (c.name.text === "call" || c.name.text === "apply")) {
    const innen = ohneKlammern(c.expression);
    if (NAMEN.has(nameVon(innen) ?? "")) return innen;
  }
  if (ts.isCallExpression(c)) return aufrufZiel(c);
  return c;
}
const istFunktion = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n)
  || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);
/** Reicht `ausdruck` eine dieser Funktionen weiter, ohne sie an der Stelle aufzurufen? */
function reichtWeiter(ausdruck) {
  let treffer = false;
  const v = (n) => {
    if (treffer) return;
    // Eine Funktion im Ausdruck: nur ihr Pfeil-Rumpf ist Wert des Ausdrucks
    // (`() => manager.sendPoll`); ein Block-Rumpf gibt ueber `return` zurueck.
    if (istFunktion(n)) {
      if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) v(n.body);
      return;
    }
    // Ein Bezeichner, der nur Name ist (`a.f`, `f: …`, `{ f: g }`), zeigt auf
    // nichts — ausser in der Kurzform `{ sendPoll }`, dort ist er auch der Wert.
    const nurName = ts.isIdentifier(n) && !ts.isShorthandPropertyAssignment(n.parent)
      && (n.parent.name === n || n.parent.propertyName === n);
    const gerufen = ts.isCallExpression(n.parent) && ohneKlammern(n.parent.expression) === n;
    if (!nurName && !gerufen && zeigtAufMarke(n)) {
      treffer = true;
      return;
    }
    ts.forEachChild(n, v);
  };
  v(ausdruck);
  return treffer;
}
const signaturGefragt = new Set();
// Nach der ersten Runde kann nur eine Datei Neues liefern, die einen der neuen
// Namen nennt — auf eine Ablage zeigt man mit ihrem Namen.
for (let neueNamen = null; !neueNamen || neueNamen.size;) {
  const suche = neueNamen && new RegExp(`\\b(${[...neueNamen].join("|")})\\b`);
  neueNamen = new Set();
  const dazu = (decl) => {
    // Ein Parameter einer Bibliothek (`push(...items)`, `set(key, value)`) wird
    // nie unter seinem Namen aufgerufen.
    if (!decl || decl.getSourceFile().isDeclarationFile || MARKEN_DEKLARATIONEN.has(decl) || UMBENANNT.has(decl)) return;
    UMBENANNT.add(decl);
    if (decl.name && (ts.isIdentifier(decl.name) || ts.isStringLiteralLike(decl.name))) {
      NAMEN.add(decl.name.text);
      neueNamen.add(decl.name.text.replace(/[^\w$]/g, "\\$&"));
    }
  };
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile || !rel(sf.fileName).startsWith("src/")) continue;
    if (suche && !suche.test(sf.text)) continue;
    const visit = (n) => {
      // `const f = …`, `x: …`, ein Vorgabewert, `{ sendPoll }`
      if ((ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n) || ts.isPropertyAssignment(n) || ts.isParameter(n))
        && n.initializer && reichtWeiter(n.initializer)) dazu(n);
      else if (ts.isShorthandPropertyAssignment(n) && reichtWeiter(n.name)) dazu(n);
      // `f = …`, `this.f = …`: die Ablage, auf die die linke Seite zeigt
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && reichtWeiter(n.right)) {
        const links = ts.isPropertyAccessExpression(n.left) ? n.left.name : n.left;
        for (const d of checker.getSymbolAtLocation(links)?.declarations ?? []) dazu(d);
      }
      // `const { sendPoll: f } = manager`
      else if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && NAMEN.has((n.propertyName ?? n.name).text ?? "")) {
        const quelle = ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.initializer;
        const typ = checker.getTypeAtLocation(quelle || n.parent);
        const prop = typ.getProperty((n.propertyName ?? n.name).text);
        if ((prop?.declarations ?? []).some((d) => MARKEN_DEKLARATIONEN.has(d) || UMBENANNT.has(d))) dazu(n);
      }
      // `return manager.sendPoll` — die Funktion, die zurueckgibt
      else if (ts.isReturnStatement(n) && n.expression && reichtWeiter(n.expression)) {
        const fn = ts.findAncestor(n.parent, istFunktion);
        dazu(fn && (fn.name ? fn : fn.parent));
      }
      // `lauf(manager.sendPoll)` — der Parameter, in den es geht
      if (ts.isCallExpression(n) && !signaturGefragt.has(n) && n.arguments.some(reichtWeiter)) {
        signaturGefragt.add(n);
        const params = checker.getResolvedSignature(n)?.getParameters() ?? [];
        n.arguments.forEach((a, i) => {
          if (reichtWeiter(a)) dazu(params[Math.min(i, params.length - 1)]?.valueDeclaration);
        });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
}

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
    if (ts.isCallExpression(n) && (MARKEN_FUNKTIONEN.has(nameVon(aufrufZiel(n)) ?? "") || zeigtAufMarke(aufrufZiel(n)))) {
      const ziel = aufrufZiel(n);
      const c = ohneKlammern(n.expression);
      // `f.call(this, raum, …)`, `f.apply(this, [raum, …])`: der erwartete Typ eines
      // Arguments wird dort aus dem Argument selbst geschlossen — ein `any`
      // erwartet dann `any`. Gefragt wird darum der Parameter von `f`.
      if (ts.isPropertyAccessExpression(c) && ohneKlammern(c.expression) === ziel) {
        const liste = c.name.text === "call" ? n.arguments.slice(1)
          : n.arguments[1] && ts.isArrayLiteralExpression(ohneKlammern(n.arguments[1])) ? ohneKlammern(n.arguments[1]).elements : [];
        for (const sig of checker.getTypeAtLocation(ziel).getCallSignatures()) {
          const params = sig.getParameters();
          liste.forEach((a, i) => { if (params[i]) pruefeSenke(a, checker.getTypeOfSymbol(params[i])); });
        }
      } else n.arguments.forEach((a) => pruefeSenke(a));
    }
    // (Eine Funktion unter anderem Namen ist seit 2586 in derselben Menge, oben.)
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
      if (ts.isCallExpression(n)) n.arguments.forEach((a) => pruefeSenke(a));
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

console.log(`unter anderem Namen: ${UMBENANNT.size} Ablagen (${[...UMBENANNT].map((d) => stelle(d)).slice(0, 8).join(", ")}), ${signaturGefragt.size} weitergereichte Argumente`);

// ── Die Anker: der Lauf hat wirklich etwas durchsucht ───────────────────────
// Ohne sie hiesse „0 Verstoesse" auch dann alles gut, wenn die Suche nichts
// gefunden haette (1375). Harte Zahlen, nicht gegen dieselbe Menge gezaehlt
// (1812): heute sind es rund 50 Stellen, die die Marke verlangen, und gut 20
// davon bekommen sie aus dem Rueckruf der Nachsende-Tuer.
ok(senken >= 30, `Anker: Stellen gefunden, an denen die Marke verlangt wird (${senken})`);
ok(senkenAusNachsendeTuer >= 15, `Anker: davon bekommen sie viele aus dem Rueckruf der Nachsende-Tuer (${senkenAusNachsendeTuer})`);
ok(UMBENANNT.size >= 20, `Anker: die Funktionen sind auch unter anderem Namen gefunden (${UMBENANNT.size} Ablagen)`);

for (const v of verstoesse) console.error("  ", v);
ok(verstoesse.length === 0,
   `keine Sende-Marke aus einer Behauptung, aus \`any\` oder hinter einer Unterdrueckung (${verstoesse.length} Verstoesse)`);

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
