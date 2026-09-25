// Die Zustell-Tuer: die Sorte ist Pflicht, und alles Weitere folgt aus ihr
// (Deckblatt 1661, Sollform in Card 0.56).
//
// DER BEFUND, DEN DIESER LAUF FESTNAGELT. Ein Feature, das etwas an einen
// anderen Menschen schickt, beantwortet fuenf Fragen. Genau EINE davon war als
// TUER gebaut (`delivery-targets.ts`) — und die ist von sieben verstreuten
// Sende-Stellen auf eine gefallen und bei einer geblieben. Die vier anderen
// waren LISTEN und sind gewachsen (Weck-Sorten 7 -> 12) oder auseinandergelaufen
// (Termin und Aufgabe stehen im Menue nebeneinander und sind in drei von fuenf
// Spalten verschieden). Dieselben Menschen haben beides geschrieben — der
// Unterschied liegt an der BAUFORM (**S12**).
//
// WAS DIESER LAUF PRUEFT, in vier Haelften:
//
//  A) DASS DIE TABELLE VOLLSTAENDIG IST — und zwar dort, wo der Uebersetzer
//     BLIND ist. Dass eine Zeile fehlt oder eine Spalte fehlt, faengt
//     `Record<DeliveryKind, DeliveryRule>` selbst; das ist gemessen (unten) und
//     braucht keinen Lauf. Was tsc NICHT sieht: eine LEERE Begruendung. `why: ""`
//     uebersetzt tadellos und ist trotzdem genau das „geht nicht" ohne Grund,
//     das **P14** verbietet. Abschnitt 1 ist der Halt dafuer.
//
//  B) DASS DIE ZIEL-MENGE AUS DER ZEILE KOMMT. Abschnitt 2 faehrt
//     `deliveryTargetsFor` gegen ECHTE P-256-Schluessel und eine echte,
//     beglaubigte Geraete-Liste (derselbe Aufbau wie
//     `delivery-targets.smoke.mjs`, **A13**) — nicht gegen einen Nachbau.
//     Mit Gegenprobe in beide Richtungen: das Zweitgeraet IST erreichbar (die
//     `anchor-fanout`-Sorte holt es), und die `anchor-only`-Sorte daneben holt
//     es nicht. Ohne die erste Haelfte hiesse die 1 vielleicht nur, dass das
//     Messinstrument kein Zweitgeraet sieht.
//
//  C) DASS DIE REIHENFOLGE AUS DER ZEILE KOMMT UND NICHT VOM AUFRUFER.
//     Abschnitte 3 bis 5. Das ist der eigentliche Gewinn: Termin und Aufgabe
//     unterscheiden sich heute darin, WANN vorgemerkt wird — und diese
//     Entscheidung liegt jetzt in der Tabelle, nicht in zwei Dateien, die man
//     nebeneinanderlegen muss.
//
//     Dazu gehoert der Halt, dass eine Sorte, die diese Tuer NICHT traegt
//     (`server-relay`, das Haus), WIRFT statt still nichts zu tun. Ohne ihn
//     liefe `deliver` durch, faende null Ziele und meldete „nicht zugestellt" —
//     ununterscheidbar von einem echten Fehlschlag, und genau diese Sorte
//     Schweigen hat 1641 zwei Dutzend Mal eingesammelt (**P16**).
//
//  D) DASS DER GEMESSENE UNTERSCHIED TERMIN/AUFGABE VERSCHWUNDEN IST — und der
//     Rest STEHEN GEBLIEBEN. Abschnitt 6 prueft die BEZIEHUNG zwischen zwei
//     Zeilen, nicht das Vorkommen einzelner Werte. BIS 1645a stand hier das
//     Gegenteil: „genau drei von fuenf Spalten verschieden, und welche". Der
//     Defekt ist als GEAENDERTE ZEILE behoben (**A20**), also misst dieser
//     Abschnitt jetzt die Gegenrichtung derselben Frage — zwei von fuenf
//     Spalten, und die Haltbarkeit NICHT darunter. Dass „gleich" dabei nicht
//     bloss heisst, dass alle Zeilen dasselbe sagen, haelt die Gegenprobe auf
//     den Kreis-Chat fest, der die alte Form noch traegt (1645c).

//  E) DASS DER MASSSTAB FUER RUECKZUEGE HAELT. Abschnitt 7, seit Schritt M
//     (Entscheidung 1661m): ein Rueckzug teilt die Zeile seiner Einladung nur,
//     wenn er sich in KEINER Spalte von ihr unterscheidet. SEIT 1645a sind es
//     DREI Rueckzuege mit eigener Zeile statt zwei, und genau das ist der Beleg,
//     dass der Massstab MISST statt zu beschreiben: die Termin-Absage teilte die
//     Zeile ihrer Einladung zu Recht, solange beide gleich schlecht gehalten
//     waren; sobald die Einladung einen Delta-Nachlieferer bekam, den die Absage
//     nicht haben kann, fielen sie auseinander. Die Gegenprobe zum Massstab ist
//     jetzt die Momente-Ruecknahme. Gemessen wird wieder eine BEZIEHUNG und eine
//     abgeleitete MENGE: WELCHE Haltbarkeits-Felder jeder Rueckzug von seiner
//     Einladung abweicht (bei allen dreien genau `sendHistory`+`resend`), und in
//     welche RICHTUNG. Eine Vertauschung traegt dieselben Werte und erfuellt das
//     nicht — gemessen an N4.
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * ER SAGT NICHTS DARUEBER, OB DIE APP DIESE TUER BENUTZT. Das misst der
//    Lauf daneben (`delivery-pipeline-wired.smoke.mjs`, Abschnitt 8). Solange
//    die tieferliegenden Sende-Funktionen von ueberall erreichbar sind, ist die
//    Tuer eine Bitte und kein Riegel — dieser Lauf misst, dass sie richtig
//    antwortet, nicht dass niemand an ihr vorbeigeht.
//  * ER SAGT NICHTS UEBER DIE VERDRAHTUNG UNTER DER ZEILE. Dass die
//    Quittungs-Kennung wirklich ins Paket kommt, dass die Quittung den
//    Warteschlangen-Eintrag raeumt und der Deckel greift, wenn sie ausbleibt —
//    das misst `termin-haltbarkeit.smoke.mjs` (1645a). Eine richtige Zeile ohne
//    Verdrahtung waere hier gruen und beim Nutzer trotzdem kaputt.
//  * ER SAGT NICHTS DARUEBER, OB DIE ZEILEN STIMMEN. Sie sind an den echten
//    Modulen gemessen worden (Schritt A), aber dieser Lauf vergleicht sie nicht
//    gegen die heutigen Sende-Stellen. Das tut das Umhaengen selbst: faellt dort
//    ein Unterschied auf, den die Tabelle nicht abbildet, ist die TABELLE falsch.
//  * KEIN DRAHT. Alles hier ist Speicher- und Modul-Ebene. Dass wirklich etwas
//    beim zweiten Geraet ankommt, ist hier nicht gefahren.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt. Gemessen gegen `f9ae5c9b`
// (origin/main) plus diesen Umbau.
//
//   hier, Node v22.22.1:            heil 5 von 5 GRUEN   ·  M5 5 von 5 ROT
//   auf der Gate-Maschine,
//   Node v22.23.2 (einzeln,
//   nicht das ganze Gate):          heil 3 von 3 GRUEN   ·  M5 3 von 3 ROT
//
// UND NACH SCHRITT M NOCH EINMAL BEIDES, weil Abschnitt 7 und zwei Zeilen
// dazugekommen sind (gemessen gegen `34f9fda9` plus diesem Umbau):
//
//   hier, Node v22.22.1:            heil 3 von 3 GRUEN   ·  M14 3 von 3 ROT
//   auf der Gate-Maschine,
//   Node v22.23.2 (einzeln):        heil 3 von 3 GRUEN   ·  M14 3 von 3 ROT
//
// Die zweite Zeile steht da, weil eine Zahl von HIER nichts darueber sagt, wie
// der Lauf DORT ausfaellt: das Gate laeuft auf dem Bau-Server, und die
// Nebenfassung weicht ab (Card 0.54). Gemessen ist beides, nicht nur das
// naheliegende.
//
// UND JEDER MUTANT MIT DEM HALT, AN DEM ER STIRBT — zwei Mutanten am selben
// Halt sagen nichts ueber die Halte dahinter (1562at):
//
//   M1  eine ZEILE fehlt (`task-list` geloescht)            -> tsc ROT, dieser Lauf startet gar nicht
//   M2  eine SPALTE fehlt (`calendar.mirror` geloescht)     -> tsc ROT, dieser Lauf startet gar nicht
//   M3  neue Sorte ohne Zeile (`| "moment-neu"`)            -> tsc ROT, dieser Lauf startet gar nicht
//   M4  leere Begruendung (`call.durability.why = ""`)      -> tsc GRUEN, hier ROT an Abschnitt 1
//   M5  `anchor-only` faechert doch auf                     -> ROT an Abschnitt 2
//   M6  `before-send` merkt erst nach dem Fehlschlag vor    -> ROT an Abschnitt 3
//   M7  Spiegel laeuft NACH dem Senden                      -> ROT an Abschnitt 4
//   M8  `audience: "unreached"` weckt doch alle             -> ROT an Abschnitt 5
//   M9  Termin und Aufgabe tauschen ihre Haltbarkeit        -> ROT an Abschnitt 3 UND 6 (s.u.)
//   M10 durchgehende Umbenennung einer Hilfsfunktion        -> GRUEN GEBLIEBEN
//   M11 der Wurf fuer `server-relay` ausgebaut               -> ROT an Abschnitt 2 (3 von 3)
//
//   — SEIT SCHRITT M (Abschnitt 7), je 3 von 3 —
//
//   M12  Aufgaben-Rueckzug traegt die Haltbarkeit seiner Einladung
//                     -> ROT, „Aufgabe: und der Unterschied sitzt in der HALTBARKEIT"
//   M12b Aufgaben-Rueckzug wird in JEDER Spalte zur Einladung
//                     -> ROT, „Aufgabe: Einladung und Rueckzug weichen ueberhaupt voneinander ab"
//   M13  Listen-Rueckzug traegt die Haltbarkeit seiner Einladung
//                     -> ROT, „Liste: und der Unterschied sitzt in der HALTBARKEIT"
//   M14  die beiden Rueckzuege TAUSCHEN ihre Haltbarkeit
//                     -> ROT, „der Listen-Rueckzug weicht in MEHR Haltbarkeits-Feldern ab" (2 gegen 4)
//   M15  nur die Richtung gekippt (`task-revoke` merkt erst nach dem Fehlschlag vor)
//                     -> ROT, „der Aufgaben-Rueckzug merkt vor, der Listen-Rueckzug erst nach dem Fehlschlag"
//   M16  jemand legt der Termin-Absage doch eine eigene Zeile an (Union + Tabelle)
//                     -> ROT, „Gegenprobe: die Termin-Absage hat KEINE eigene Zeile"
//   M17  die Rueckzugs-Zeile weckt wie eine Einladung (`kind: "task"`)
//                     -> ROT, „Rueckzugs-Zeile und `onRevoke` der Einladung sagen dasselbe"
//   M18  der Rueckzug kennt selbst einen Rueckzug (`onRevoke: "revoke"`)
//                     -> ROT, „Aufgabe-Rueckzug kennt selbst keinen Rueckzug"
//   M19  `calendar.wake.onRevoke` faellt weg
//                     -> ROT, aber an einem BESTEHENDEN Halt („Termin-Absage weckt still"),
//                        NICHT am Anker in Abschnitt 7 (s.u.)
//   M20  beide neuen Begruendungs-Saetze umformuliert
//                     -> GRUEN GEBLIEBEN 3/3
//
// DER VERGLEICHS-HELFER IST DABEI AUS ABSCHNITT 6 HERAUSGEHOBEN WORDEN, damit
// Abschnitt 7 dieselbe Messung benutzt statt einer zweiten Kopie. Ein Refactor
// an der eigenen Messtechnik kann einen Halt stumpf machen, ohne dass etwas rot
// wird — also gegengeprueft, dass Abschnitt 6 danach weiter beisst: die
// Vertauschung von Termin und Aufgabe 3/3 ROT (an Abschnitt 3, wie gehabt), und
// eine vierte abweichende Spalte am Termin 3/3 ROT an Abschnitt 6 selbst
// („dieselbe Antwort auf Offline"). Der zweite Mutant war noetig, weil der erste
// Abschnitt 6 gar nicht erreicht — er stirbt vorher.
//
//   — SEIT 1645a (Abschnitte 3, 5, 6 und 7 umgeschrieben), je 3 von 3, gemessen
//     gegen `faf777a9` plus diesem Umbau, hier auf Node v22.22.1. Der heile
//     Stand: 3 von 3 GRUEN. Die HISTORISCHEN Mutanten M9, M14, M15, M16 und M19
//     oben zeigen auf Halte, die es in dieser Form nicht mehr gibt — sie bleiben
//     als Protokoll stehen, nicht als heutige Zusage. —
//
//   N1  `calendar` zurueck auf die alte Termin-Form (alle vier Felder)
//                     -> ROT, Abschnitt 6 „DIESELBE Haltbarkeit (1645a)" und
//                        Abschnitt 3 „TROTZDEM vorgemerkt, und zwar vorher"
//   N2  `calendar-revoke` zurueck auf die alte Termin-Form
//                     -> ROT, Abschnitt 3 „Termin-Absage: ebenfalls vorgemerkt VOR dem Senden"
//   N3  `task-list-revoke` zurueck auf die alte Termin-Form (1645d)
//                     -> ROT, Abschnitt 7 „Liste-Rueckzug: vorgemerkt vor dem Senden"
//                        UND „der Unterschied sind genau Sende-Historie und Nachlieferer"
//   N4  Einladung und Absage TAUSCHEN ihre Haltbarkeit
//                     -> ROT, Abschnitt 7 „Termin: der Unterschied sind genau
//                        Sende-Historie und Nachlieferer (keiner)" — eine Vertauschung
//                        traegt dieselben Werte und faellt trotzdem durch
//   N5  reine Umbenennung an der Tuer (`ackFuer`, `wartetAufQuittung`)
//                     -> GRUEN GEBLIEBEN 3/3, wie es sein muss
//
// DREI HALTE IN ABSCHNITT 7 HABEN KEINEN EIGENEN MUTANTEN, und der Grund gehoert
// dazu (1562at — ein Mutant belegt nur die Zusicherungen BIS zu der, an der er
// stirbt):
//
//  * „die beiden Rueckzuege sind untereinander verschieden" laesst sich nicht
//    einzeln rot machen. Einladung und Listen-Einladung tragen dieselbe
//    Haltbarkeit; macht man die beiden Rueckzuege gleich, wird die Zaehlung
//    davor zwangslaeufig auch gleich, und der Halt darueber stirbt zuerst. Der
//    Halt bleibt stehen, weil er direkt sagt, was gemeint ist — und weil er
//    eigenstaendig wird, sobald die zwei Einladungen auseinandergehen.
//  * Der ANKER der Abwesenheits-Pruefung („…weil sie in der Zeile des Termins
//    schon einen Platz hat") wird von M19 nicht erreicht: ein bestehender Halt
//    weiter oben faengt dieselbe Aenderung frueher. Er steht trotzdem hier,
//    damit Abschnitt 7 seine Vorbedingung LOKAL nennt und nicht darauf
//    angewiesen ist, dass jemand den anderen Abschnitt mitliest.
//
// M20 WIRD GESETZT, UM ZU SEHEN, DASS ER NICHT ROT WIRD. `ohneProsa` wirft die
// `why`-Saetze weg; ein Lauf, der bei einer Umformulierung ausschlaegt, zeigt auf
// Wortlaut statt auf die Zusicherung (1575c). Die SORTEN-NAMEN (`task-revoke`)
// sind dagegen bewusst festgenagelt — sie sind das, was die Aufrufstelle der Tuer
// uebergibt, also die Zusicherung selbst und kein beilaeufiger Name.
//
// M1 bis M3 sind der eigentliche Riegel, und sie sterben VOR diesem Lauf — das
// ist Absicht und der Grund, warum die Tabelle ein `Record` ist und keine Liste:
// eine halb deklarierte Sorte uebersetzt gar nicht erst. M4 ist die Luecke, die
// genau darum bleibt: der Uebersetzer zaehlt Felder, er liest keine Saetze.
// M10 wird gesetzt, um zu sehen, dass er NICHT rot wird — ein Lauf, der bei
// einer harmlosen Umbenennung ausschlaegt, zeigt auf Namen statt auf Zusagen und
// wird beim naechsten fremden Umbau weggeklickt (1575c).
//
// M9 IST DER LEHRREICHE, UND ZWAR AN EINEM HALT, DER GRUEN BLIEB. Die
// Vertauschung laesst „genau drei von fuenf Spalten verschieden" UNBERUEHRT —
// nach dem Tausch sind es wieder drei, nur im falschen Amt. Gefangen haben sie
// allein die zwei RICHTUNGS-Halte am Ende von Abschnitt 6 („die Aufgabe merkt
// vor, der Termin erst nach dem Fehlschlag — nicht umgekehrt"). Genau das ist
// der Unterschied zwischen einer Zaehlung und einer Beziehung (1575f): eine
// Vertauschung traegt dieselben Werte.
//
// UND ZWEI SACHEN, DIE DIESER LAUF AN SICH SELBST GEFUNDEN HAT — beide standen
// in seiner ersten Fassung und waren gruen bzw. falsch rot:
//
//  * Der Parser der Weck-Union schnitt bis zum ersten `;` und lief in ein
//    KOMMENTAR-Semikolon; zwei echte Sorten fehlten, dafuer stand eine aus dem
//    Kommentar drin. Die Gegenprobe „mindestens zehn gefunden" war dabei gruen —
//    9 echte plus 1 aus dem Kommentar sind auch zehn. Sie fragt jetzt nicht mehr
//    nach einer Zahl, sondern danach, ob die GANZE Union verbraucht wurde.
//  * Der Spalten-Vergleich in Abschnitt 6 zaehlte VIER statt drei, weil er die
//    Begruendungs-Saetze mitverglich. `why` ist Prosa, keine Politik — jetzt
//    wird ohne sie verglichen, und damit haengt die Zusage auch nicht mehr am
//    Wortlaut.
//
// UND EINE, DIE BEIM MESSEN AUFFIEL: der erste Anlauf von M8 griff GAR NICHT
// (das Suchmuster passte in der Einrueckung nicht), und der Lauf blieb gruen —
// ununterscheidbar von „der Halt taugt nichts". Erst der Beleg, DASS der Mutant
// im Baum steht, macht sein Ergebnis lesbar (1375).
//
// Laeuft als:  npx tsx tests/delivery-pipeline.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { clearServerVerbuende } = await import("../src/app/lib/signal/guardian-targets.ts");
const { clearProvenKinship } = await import("../src/app/lib/group-actor-proof.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
// Als NAMENSRAUM, damit Abschnitt 1 die Sorten aus DERSELBEN Quelle zaehlt, aus
// der die Tuer sie liest — sonst koennten Lauf und Tabelle auseinanderlaufen.
const tuer = await import("../src/app/lib/delivery-pipeline.ts");
const { DELIVERY_RULES, deliveryTargetsFor, deliver } = tuer;

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";

/** Ein frisches Geraet: Schluesselpaar + selbst-zertifizierende Kennung. */
async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/**
 * Eine ganze Person aufbauen und ihre `device_roster`-Nachricht ueber den ECHTEN
 * Sende-Weg bauen lassen — nicht ueber eine nachgebaute kanonische Form, sonst
 * pruefte der Lauf nur zwei Kopien derselben Idee gegeneinander. Uebernommen aus
 * `delivery-targets.smoke.mjs` (**A13**).
 */
async function buildPerson(deviceCount) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(await newDevice());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));

  const certs = {};
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  for (const d of [...devices.slice(1), devices[0]]) {
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }

  asDevice(devices[0], { isMainDevice: true });
  const roster = {};
  for (const [i, d] of devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");
  const msg = await buildMyDeviceRosterMessage();
  return { devices, acct, certs, msg };
}

// ── Abschnitt 1: die Tabelle ist vollstaendig — auch dort, wo tsc blind ist ──
//
// Dass jede Sorte eine Zeile und jede Zeile alle fuenf Spalten hat, faengt der
// Uebersetzer (M1/M2/M3 oben, alle drei tsc-rot). Hier steht der Halt fuer das,
// was er NICHT sieht: eine leere Begruendung. Wo eine Spalte leer ist, verlangt
// ihr Datentyp einen Satz — aber `why: ""` erfuellt `string` tadellos.
{
  const SORTEN = Object.keys(DELIVERY_RULES);
  ok(SORTEN.length >= 10, `Vorbedingung: die Tabelle traegt Zeilen (${SORTEN.length})`);

  // Ein Satz, der traegt, ist laenger als ein Achselzucken. 40 Zeichen ist die
  // Untergrenze, nicht das Ziel — sie faengt `""`, `"—"` und `"n/a"`.
  const MIN = 40;
  // `ask` seit 1816 (Card 0.69): acht Zeilen sagen „fragt nicht" und brauchen
  // dafuer einen Satz. Ob die Spalte zu den uebrigen passt (fragt nur, wer
  // quittiert), prueft `delivery-ask.smoke.mjs`; hier nur, dass sie da ist und
  // ihr Nein begruendet.
  //
  // ALLE ACHT, nicht sechs (1818). Die zwei juengsten standen hier nicht, und
  // dieser Abschnitt ist die EINZIGE Stelle, die eine leere Begruendung
  // ueberhaupt faengt — der Uebersetzer zaehlt Felder, er liest keine Saetze.
  // Seit die Card ihre Zeilen nicht mehr abschreibt (0.57), ist der `why`-Satz
  // der einzige Ort, an dem der Grund einer Sorte steht; eine Spalte, die hier
  // fehlt, waere ein Grund, den niemand mehr vermisst (**P14**).
  const spalten = ["targets", "wake", "durability", "mirror", "offline", "ask", "expiry", "spread"];
  let leer = 0;
  let saetze = 0;
  for (const sorte of SORTEN) {
    const zeile = DELIVERY_RULES[sorte];
    for (const spalte of spalten) {
      ok(zeile[spalte] !== undefined && zeile[spalte] !== null,
         `${sorte}.${spalte} ist da`);
      const why = zeile[spalte]?.why;
      if (why === undefined) continue;
      saetze++;
      if (typeof why !== "string" || why.trim().length < MIN) {
        leer++;
        console.error("FAIL:", `${sorte}.${spalte}.why ist kein Satz: ${JSON.stringify(why)}`);
      }
    }
  }
  ok(saetze > 0, `Gegenprobe: es gibt ueberhaupt Begruendungen zu pruefen (${saetze})`);
  ok(leer === 0, `jede leere Spalte traegt einen Satz (${saetze} geprueft, ${leer} ohne)`);

  // Und die Weck-Sorten, die eine Zeile nennt, muessen es wirklich geben — sonst
  // ist die Tabelle mit der Union `WakeupKind` auseinandergelaufen, also genau
  // der Fehler, gegen den sie gebaut ist. Gegen die ECHTE Union gemessen, nicht
  // gegen eine Abschrift.
  //
  // KOMMENTARE ZUERST WEG. Die erste Fassung dieser Zeilen schnitt bis zum
  // ersten `;` NACH `export type WakeupKind` — und in der Union steht ein
  // Kommentar, der selbst ein Semikolon enthaelt („nie gesendet; die
  // Empfangsseite …"). Der Schnitt fiel also mitten hinein: zwei echte Sorten
  // fehlten, dafuer stand eine aus dem Kommentar drin. Die Gegenprobe
  // („mindestens zehn gefunden") sagte dazu GRUEN — 9 echte plus 1 aus dem
  // Kommentar sind auch zehn. Ein Suchmuster, das etwas findet, ist noch keine
  // Messung (1375).
  const pushQuelle = await import("node:fs").then((fs) =>
    fs.readFileSync(new URL("../src/app/lib/signal/push-wakeup.ts", import.meta.url), "utf8"));
  const ohneKommentar = pushQuelle.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const abUnion = ohneKommentar.slice(ohneKommentar.indexOf("export type WakeupKind"));
  const unionText = abUnion.slice(abUnion.indexOf("=") + 1, abUnion.indexOf(";"));
  const echteSorten = new Set((unionText.match(/'([a-z]+)'/g) ?? []).map((x) => x.slice(1, -1)));

  // DIE GEGENPROBE AUF DEN PARSER, und sie fragt nicht nach einer ZAHL, sondern
  // danach, ob wirklich die GANZE Union verbraucht wurde: nimmt man jedes
  // `| 'name'` heraus, darf nichts als Leerraum uebrigbleiben. Ein abgeschnittener
  // Schnitt faellt hier auf, eine gewachsene Union nicht — sie soll ja wachsen.
  const rest = unionText.replace(/\|\s*'[a-z]+'/g, "").trim();
  warnPoint(rest === "", `Gegenprobe: die ganze Weck-Union ist gelesen (Rest: ${JSON.stringify(rest)})`);
  warnPoint(!echteSorten.has("gibtesnicht"), "Gegenprobe: die Menge ist nicht einfach alles");

  // 1874: DIE ZAHL HAENGT NICHT MEHR AN DER ZEILEN-ZAHL. Hier stand
  // `echteSorten.size >= SORTEN.length - 4` — eine Faustregel aus der Zeit, als
  // jede neue Zeile ungefaehr eine neue Weck-Sorte mitbrachte. Zwoelf neue
  // Zeilen teilen sich die vorhandenen Weck-Sorten, und die Regel wurde rot,
  // ohne dass irgendetwas auseinandergelaufen waere. Gemessen wird jetzt, was
  // wirklich gilt: die Union traegt jede Sorte, die die Tabelle NENNT.
  const genannt = new Set();
  for (const sorte of SORTEN) {
    const w = DELIVERY_RULES[sorte].wake;
    for (const k of [w.kind, w.onRevoke]) if (k) genannt.add(k);
  }
  ok(genannt.size >= 5, `Vorbedingung: die Tabelle nennt ueberhaupt Weck-Sorten (${genannt.size})`);
  warnPoint(echteSorten.size >= genannt.size,
     `die Union traegt mindestens die Sorten, die die Tabelle nennt (${echteSorten.size} >= ${genannt.size})`);

  let unbekannt = 0;
  for (const k of genannt) {
    if (!echteSorten.has(k)) { unbekannt++; console.error("FAIL:", `Weck-Sorte '${k}' gibt es in der Union nicht`); }
  }
  warnPoint(unbekannt === 0, "jede genannte Weck-Sorte steht wirklich in der Union");
}

// ── Die Personen bauen (jede in ihrer eigenen localStorage-Welt) ─────────────
store.clear();
const bea = await buildPerson(2);                // Bea: Handy + PC
const [beaHandy, beaPc] = bea.devices;
ok(!!bea.msg?.rosterAttestation, "Vorbedingung: Bea legt den Beweis fuer ihre Liste bei");

clearServerVerbuende();
clearProvenKinship();
store.clear();
const ich = await newDevice();
store.set("aregoland_identity", JSON.stringify({
  deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, privateKeyJwk: ich.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
}));
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: beaHandy.deviceId, displayName: "Bea", addedAt: "2026-01-01T00:00:00.000Z" },
]));
ok(await handleIncomingDeviceRoster(beaHandy.deviceId, bea.msg),
   "Vorbedingung: Beas beglaubigte Geraete-Liste kommt an");

// ── Abschnitt 2: die Ziel-Menge kommt aus der Zeile ──────────────────────────
//
// Vier Sorten, vier Formen von Spalte 1 — an derselben Person, in derselben
// Sekunde. Die Gegenprobe steht dabei nicht daneben, sie ist die erste Zeile:
// dass Beas PC ueberhaupt erreichbar IST, muss belegt sein, bevor eine 1 etwas
// bedeutet.
{
  const ids = (kind, anchors) =>
    deliveryTargetsFor(kind, { fromDeviceId: ich.deviceId, anchors }).map((t) => t.deviceId).sort();

  const nachricht = ids("message", [beaHandy.deviceId]);
  ok(nachricht.length === 2,
     `anchor-fanout holt Beas belegtes Zweitgeraet dazu (${nachricht.length})`);
  ok(nachricht.includes(beaPc.deviceId), "Gegenprobe: Beas PC IST erreichbar");

  // DAS BEISPIEL FUER `anchor-only` IST SEIT 1967b EIN ANDERES. Bis dahin stand
  // hier die Aufgabe; seit 1967b traegt sie `person-devices` wie der Termin
  // (1645k), und der Halt braucht eine Sorte, die WIRKLICH bei der Kennung
  // bleibt. Das ist der Aufgaben-STATUS: eine der zwoelf, die nicht durch diese
  // Tuer senden — ihre Spalte beschreibt, sie entscheidet nicht (1967b).
  const status = ids("task-status", [beaHandy.deviceId]);
  ok(status.length === 1 && status[0] === beaHandy.deviceId,
     `anchor-only bleibt bei der eingebackenen Kennung (${status.length}) — dieselbe Person, dieselbe Sekunde`);
  // Und die Aufgabe selbst faechert jetzt auf — dieselbe Person, dieselbe
  // Sekunde, andere Spalte (gemessen in `aufgabe-mensch.smoke.mjs`).
  const aufgabe = ids("task", [beaHandy.deviceId]);
  ok(aufgabe.length === 2 && aufgabe.includes(beaPc.deviceId),
     `die Aufgabe holt Beas belegtes Zweitgeraet dazu (${aufgabe.length}, 1967b)`);

  const bereich = ids("group-area", [beaHandy.deviceId]);
  ok(bereich.length === 2, `person-devices holt jedes belegte Geraet (${bereich.length})`);

  const haus = ids("space", [beaHandy.deviceId]);
  ok(haus.length === 0, "server-relay faechert beim Absender gar nicht auf");

  // Und die Tuer sagt es LAUT, statt still nichts zu tun. Ohne diesen Halt
  // liefe `deliver("space", …)` durch, faende null Ziele und meldete
  // „nicht zugestellt" — ununterscheidbar von einem echten Fehlschlag. Genau
  // diese Sorte Schweigen hat 1641 zwei Dutzend Mal eingesammelt.
  let geworfen = null;
  try {
    await deliver("space", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] }, draht(true));
  } catch (e) { geworfen = e; }
  ok(geworfen instanceof Error && /server-relay/.test(String(geworfen.message)),
     `eine Sorte, die diese Tuer nicht traegt, wirft — statt still nichts zu tun (${geworfen?.message ?? "nichts geworfen"})`);

  // Der Anker faellt nie weg (**P16**), und das eigene Geraet wird nie zum Ziel.
  ok(nachricht.includes(beaHandy.deviceId) && bereich.includes(beaHandy.deviceId),
     "der Anker steht in jeder auffaechernden Menge");
  const mitMir = ids("message", [beaHandy.deviceId, ich.deviceId]);
  ok(!mitMir.includes(ich.deviceId), "das eigene Geraet wird nie zum Ziel");

  // Und der Paar-Raum ist der echte, nicht irgendeine Zeichenkette.
  const ziel = deliveryTargetsFor("message", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] })
    .find((t) => t.deviceId === beaPc.deviceId);
  ok(ziel?.roomId === deriveRoomId(ich.deviceId, beaPc.deviceId),
     "jedes Ziel traegt seinen echten Paar-Raum");
}

/** Eine Leitung, die jeden Griff der Tuer in der Reihenfolge mitschreibt. */
function draht(sendResult) {
  const spur = [];
  return {
    spur,
    send: async (t) => { spur.push(`send:${t.deviceId}`); return typeof sendResult === "function" ? sendResult(t) : sendResult; },
    ensure: (t) => { spur.push(`ensure:${t.deviceId}`); },
    park: (t) => { spur.push(`park:${t.deviceId}`); },
    unpark: (t) => { spur.push(`unpark:${t.deviceId}`); },
    note: (t, phase) => { spur.push(`note:${phase}:${t.deviceId}`); },
    wake: (t, how) => { spur.push(`wake:${how.via}:${how.kind ?? "-"}:${t.deviceId}`); },
    mirror: () => { spur.push("mirror"); },
  };
}

// ── Abschnitt 3: WANN vorgemerkt wird, entscheidet die Zeile ─────────────────
//
// Das ist der Kern. Termin und Aufgabe gehen an dieselbe Sorte Ziel und
// unterscheiden sich genau hier — und die Entscheidung liegt jetzt an EINER
// Stelle statt in zwei Dateien.
{
  const anfrage = { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] };

  // Aufgabe, Leitung steht: trotzdem vorgemerkt, denn `before-send`.
  const a = draht(true);
  await deliver("task", anfrage, a);
  const parkA = a.spur.findIndex((s) => s.startsWith("park:"));
  const sendA = a.spur.findIndex((s) => s.startsWith("send:"));
  ok(parkA >= 0 && sendA >= 0 && parkA < sendA,
     `Aufgabe: vorgemerkt VOR dem Senden (${a.spur.join(" ")})`);

  // TERMIN, LEITUNG STEHT: seit 1645a genauso vorgemerkt. Bis dahin nicht — der
  // Sende-Aufruf gab `true`, und das galt als Beleg. `true` heisst aber nur, dass
  // der Datenkanal die Bytes genommen hat: zuckte die Leitung danach, war der
  // Termin weg, und der Absender sah ein Ja (**P16**).
  const b = draht(true);
  const erg = await deliver("calendar", anfrage, b);
  const parkB = b.spur.findIndex((s) => s.startsWith("park:"));
  const sendB = b.spur.findIndex((s) => s.startsWith("send:"));
  ok(parkB >= 0 && sendB >= 0 && parkB < sendB,
     `Termin: bei gelungenem Sende-Aufruf TROTZDEM vorgemerkt, und zwar vorher (${b.spur.join(" ")})`);
  // Zwei vorgemerkt, nicht eines: seit 1645k geht der Termin an jedes belegte
  // Geraet des Menschen (`person-devices`), also auch an Beas PC.
  ok(erg.delivered === true && erg.parkedDeviceIds.length === 2 && erg.parkedDeviceIds.includes(beaPc.deviceId),
     `Termin: das Ergebnis sagt dasselbe wie die Spur (${erg.parkedDeviceIds.length})`);

  // Und die Termin-ABSAGE genauso. Eine verlorene Absage laesst beim Empfaenger
  // einen Termin stehen, der nicht mehr gilt — dieselbe Klasse Fehler.
  const r = draht(true);
  await deliver("calendar-revoke", anfrage, r);
  const parkR = r.spur.findIndex((s) => s.startsWith("park:"));
  const sendR = r.spur.findIndex((s) => s.startsWith("send:"));
  ok(parkR >= 0 && sendR >= 0 && parkR < sendR,
     `Termin-Absage: ebenfalls vorgemerkt VOR dem Senden (${r.spur.join(" ")})`);

  // DIE GEGENPROBE, DASS DIESE MESSUNG EIN „NACH DEM SENDEN" UEBERHAUPT SEHEN
  // KANN. Ohne sie hiesse „vorher" oben vielleicht nur, dass `draht` immer
  // zuerst `park` schreibt.
  //
  // HIER STAND BIS 1758 DER KREIS-CHAT (`after-failed-send`), BIS 1758h DIE
  // DATEI (`before-send-if-acked`: gegenueber einer Gegenseite ohne Quittung
  // erst nach einem Fehlschlag vorgemerkt). Beide Formen gibt es nicht mehr —
  // ein Vormerken NACH dem Senden kommt in der Tuer nicht mehr vor, und genau
  // das verlor die Mitglieder hinter einem Abbruch (1846d). Was je Ziel
  // verschieden bleibt, ist das RAEUMEN: gegenueber einer Gegenseite ohne
  // Quittung traegt die Tuer den Eintrag nach gelungenem Senden selbst wieder
  // aus (`unpark`). Das ist der Griff, der NACH dem Senden kommt — an ihm wird
  // gemessen, dass die Spur die andere Reihenfolge sehen kann.
  //
  // `draht` bietet kein `acknowledges` an — also gilt fuer ihn „quittiert nicht".
  const g = draht(true);
  const ergG = await deliver("file", anfrage, g);
  const parkG1 = g.spur.findIndex((s) => s.startsWith("park:"));
  const sendG1 = g.spur.findIndex((s) => s.startsWith("send:"));
  const unparkG1 = g.spur.findIndex((s) => s.startsWith("unpark:"));
  ok(parkG1 >= 0 && sendG1 >= 0 && parkG1 < sendG1,
     `Datei, Gegenseite ohne Quittung: TROTZDEM vorab vorgemerkt (${g.spur.join(" ")})`);
  ok(unparkG1 >= 0 && sendG1 < unparkG1 && ergG.parkedDeviceIds.length === 0,
     `Gegenprobe: …und NACH gelungenem Senden von der Tuer wieder ausgetragen (${g.spur.join(" ")})`);
  const g2 = draht(false);
  const ergG2 = await deliver("file", anfrage, g2);
  ok(!g2.spur.some((s) => s.startsWith("unpark:")) && ergG2.parkedDeviceIds.length === 2,
     `…und bei toter Leitung bleibt der Eintrag liegen — ausgetragen wird nur auf Erfolg (${g2.spur.join(" ")})`);
  // …und die dritte Richtung: dieselbe Zeile, dieselbe Runde, nur sagt der
  // Aufrufer diesmal „diese Gegenseite quittiert". Ohne sie hiesse das `unpark`
  // oben vielleicht nur, dass `file` IMMER auf den Sende-Erfolg raeumt.
  const g3 = { ...draht(true), acknowledges: () => true };
  const ergG3 = await deliver("file", anfrage, g3);
  const parkG3 = g3.spur.findIndex((s) => s.startsWith("park:"));
  const sendG3 = g3.spur.findIndex((s) => s.startsWith("send:"));
  ok(parkG3 >= 0 && sendG3 >= 0 && parkG3 < sendG3,
     `Gegenprobe: gegenueber einer quittierenden Gegenseite merkt DIESELBE Zeile ebenso vorab vor (${g3.spur.join(" ")})`);
  ok(!g3.spur.some((s) => s.startsWith("unpark:")) && ergG3.parkedDeviceIds.length === 2,
     `…und traegt NICHTS aus — dort raeumt allein die Quittung (${g3.spur.join(" ")})`);

  // 1758/1846: UND VOR DEM ERSTEN ZIEL, NICHT VOR JEDEM EINZELNEN. Das ist der
  // Unterschied, an dem 1846 haengt: bei sechzehn Mitgliedern kommt eine
  // abgebrochene Sendung fuer die spaeteren nie bis zu ihrer `park`-Zeile. Die
  // Spur muss also ALLE `park:` vor dem ERSTEN `send:` zeigen.
  const viele = draht(true);
  await deliver("group-message", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId, beaPc.deviceId] }, viele);
  const erstesSenden = viele.spur.findIndex((s) => s.startsWith("send:"));
  const letztesParken = viele.spur.map((s, i) => [s, i]).filter(([s]) => s.startsWith("park:")).map(([, i]) => i).pop();
  ok(viele.spur.filter((s) => s.startsWith("park:")).length === 2,
     `Kreis-Chat: fuer JEDES Mitglied vorgemerkt (${viele.spur.join(" ")})`);
  ok(erstesSenden >= 0 && letztesParken !== undefined && letztesParken < erstesSenden,
     `…und ALLE Eintraege liegen, bevor das ERSTE Mitglied etwas bekommt (${viele.spur.join(" ")})`);

  // Die Sende-Historie haengt an derselben Zeile: Aufgabe und Termin-Einladung
  // tragen ein, die Absage nicht — sie hat keinen Delta-Nachlieferer, dem eine
  // Vorab-Marke etwas ersparen muesste.
  ok(a.spur.some((s) => s.startsWith("note:")), "Aufgabe: steht in der Sende-Historie");
  ok(b.spur.some((s) => s.startsWith("note:")), "Termin-Einladung: steht in der Sende-Historie");
  ok(!r.spur.some((s) => s.startsWith("note:")), "Termin-Absage: steht in keiner Sende-Historie");
}

// ── Abschnitt 4: der eigene Spiegel — einmal, und vor dem Senden ─────────────
//
// Was ich geschrieben habe, gehoert auf meine eigenen Geraete, ob die Gegenseite
// erreichbar ist oder nicht. Eine Sorte ohne Topf spiegelt gar nicht — auch dann
// nicht, wenn der Aufrufer den Griff anbietet.
{
  const anfrage = { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] };

  const a = draht(false);
  await deliver("message", anfrage, a);
  ok(a.spur[0] === "mirror", `Nachricht: gespiegelt VOR dem ersten Griff nach aussen (${a.spur[0]})`);
  ok(a.spur.filter((s) => s === "mirror").length === 1,
     "genau einmal je Sendung, nicht je Ziel (zwei Ziele, ein Spiegel)");

  const b = draht(true);
  await deliver("call", anfrage, b);
  ok(!b.spur.includes("mirror"),
     "Anruf: kein Topf, also kein Spiegel — obwohl der Aufrufer einen anbietet");
}

// ── Abschnitt 5: wen die Tuer weckt und womit ────────────────────────────────
{
  const anfrage = { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] };

  // Nur das eine Ziel ist offline: geweckt wird genau dieses, nicht beide.
  const a = draht((t) => t.deviceId === beaHandy.deviceId);
  const erg = await deliver("message", anfrage, a);
  const geweckt = a.spur.filter((s) => s.startsWith("wake:"));
  ok(geweckt.length === 1 && geweckt[0] === `wake:wakeup:message:${beaPc.deviceId}`,
     `Nachricht: nur das nicht erreichte Ziel wird geweckt (${geweckt.join(",")})`);
  ok(erg.delivered === true && erg.pendingDeviceIds.length === 1,
     "Gegenprobe: das andere Ziel hat live angenommen");

  // Anruf: an JEDES Ziel, auch an das erreichte — es soll ueberall klingeln.
  const b = draht(true);
  await deliver("call", anfrage, b);
  const klingeln = b.spur.filter((s) => s.startsWith("wake:"));
  ok(klingeln.length === 2 && klingeln.every((s) => s.startsWith("wake:call-push:")),
     `Anruf: jedes Ziel, ueber den Anruf-Push (${klingeln.join(",")})`);

  // Ein Rueckzug waehlt die STILLE Sorte — wo die Zeile eine hat. Beispiel ist
  // seit 1645a die Momente-Ruecknahme: sie teilt die Zeile ihrer Einladung, denn
  // ihr Unterschied steckt ALLEIN im Weckruf, und dafuer hat `wake` mit
  // `onRevoke` einen Platz IN der Zeile. Die Termin-Absage war bis dahin der
  // zweite solche Fall; seit ihre Einladung einen Delta-Nachlieferer hat, den
  // sie nicht haben kann, hat sie eine eigene Zeile.
  const c = draht(false);
  await deliver("group-moment", { ...anfrage, revoke: true }, c);
  ok(c.spur.some((s) => s.startsWith("wake:wakeup:revoke:")),
     `Momente-Ruecknahme weckt still (${c.spur.filter((s) => s.startsWith("wake:")).join(",")})`);

  // Und die eigene Zeile weckt genauso still, nur aus ihrem eigenen `kind`
  // statt aus dem `onRevoke` der Einladung. Gemessen wird die BEZIEHUNG: die
  // Einladung weckt laut, ihre Absage still — eine Vertauschung traegt dieselben
  // zwei Werte und erfuellt das nicht.
  const c2 = draht(false);
  await deliver("calendar-revoke", anfrage, c2);
  const laut = draht(false);
  await deliver("calendar", anfrage, laut);
  const sorte = (d) => (d.spur.find((s) => s.startsWith("wake:wakeup:")) ?? "").split(":")[2];
  ok(sorte(c2) === "revoke" && sorte(laut) === "calendar",
     `Termin: die Einladung weckt laut, die Absage still (${sorte(laut)} / ${sorte(c2)})`);

  // Und wo sie keine hat, wird gar nicht geweckt — statt ersatzweise laut.
  const d = draht(false);
  await deliver("message", { ...anfrage, revoke: true }, d);
  ok(!d.spur.some((s) => s.startsWith("wake:")),
     "Nachricht kennt keinen Rueckzug: dann weckt sie auch nicht ersatzweise laut");
}

// OHNE DIE BEGRUENDUNGEN VERGLEICHEN — von Abschnitt 6 UND 7 benutzt. `why` ist
// Prosa, keine Politik: zwei Zeilen, die dieselbe Form der Ziel-Menge haben und
// sie verschieden BEGRUENDEN, sind in dieser Spalte gleich. Die erste Fassung
// verglich die ganzen Spalten und zaehlte darum vier statt drei: `targets.how`
// ist bei beiden `anchor-only`, nur die Saetze daneben unterscheiden sich. So
// gemessen haengt die Zusage ausserdem nicht am Wortlaut — wer eine Begruendung
// umformuliert, macht diesen Lauf nicht rot (1575c).
const ohneProsa = (x) => {
  if (Array.isArray(x)) return x.map(ohneProsa);
  if (x && typeof x === "object") {
    const out = {};
    for (const [k, v] of Object.entries(x)) if (k !== "why") out[k] = ohneProsa(v);
    return out;
  }
  return x;
};
const gleich = (x, y) => JSON.stringify(ohneProsa(x)) === JSON.stringify(ohneProsa(y));

const SPALTEN = ["targets", "wake", "durability", "mirror", "offline"];
/** In WELCHEN der fuenf Spalten sich zwei Zeilen unterscheiden. */
const spaltenDiff = (a, b) => SPALTEN.filter((s) => !gleich(a[s], b[s]));
/** Und eine Ebene feiner: welche Felder der Haltbarkeits-Spalte abweichen. */
const haltbarkeitDiff = (a, b) => {
  const felder = new Set([...Object.keys(a.durability), ...Object.keys(b.durability)]);
  felder.delete("why");
  return [...felder].filter((f) => !gleich(a.durability[f], b.durability[f]));
};

// ── Abschnitt 6: Termin und Aufgabe tragen DIESELBE Haltbarkeit ─────────────
//
// BIS 1645a STAND HIER DAS GEGENTEIL, und das ist der Punkt: der Abschnitt hiess
// „der gemessene Unterschied bleibt stehen" und nagelte fest, dass Termin und
// Aufgabe in DREI von fuenf Spalten verschieden sind. Behoben ist der
// Unterschied als GEAENDERTE ZEILE (**A20**) — nicht als Riegel an zwei
// Sende-Stellen. Was hier jetzt steht, ist die Gegenrichtung derselben Frage:
// dass die Haltbarkeit wirklich zusammengefallen ist und die uebrigen
// Unterschiede STEHEN GEBLIEBEN sind (ein Termin ist keine Aufgabe — anderer
// Weckruf, andere Toepfe).
//
// Geprueft wird die BEZIEHUNG zwischen zwei Zeilen, nicht das Vorkommen
// einzelner Werte: „genau zwei von fuenf Spalten verschieden, und diese zwei"
// (bis 1645k zwei, mit 1645k drei, seit 1967b wieder zwei — die Ziel-Menge ist
// aus der Liste heraus, weil die Aufgabe den Menschen jetzt genauso meint wie
// der Termin).
// Eine Vorkommens-Pruefung koennte eine Vertauschung nicht sehen — beide Zeilen
// truegen dann immer noch dieselben Werte, nur im falschen Amt (1575f).
{
  const t = DELIVERY_RULES.calendar;
  const a = DELIVERY_RULES.task;

  // OHNE DIE BEGRUENDUNGEN VERGLEICHEN. `why` ist Prosa, keine Politik — zwei
  // Zeilen, die dieselbe Form der Ziel-Menge haben und sie verschieden
  // BEGRUENDEN, sind in dieser Spalte gleich. Die erste Fassung verglich die
  // ganzen Spalten und zaehlte darum vier statt drei: `targets.how` ist bei
  // beiden `anchor-only`, nur die Saetze daneben unterscheiden sich. So gemessen
  // haengt die Zusage ausserdem nicht mehr am Wortlaut — wer eine Begruendung
  // umformuliert, macht diesen Lauf nicht rot (1575c).
  // Seit 1967b wieder DIESELBE Ziel-Menge: 1645k hat den Termin auf den
  // Menschen gestellt, 1967b die Aufgabe hinterher. Zwischen den beiden stand
  // hier das Gegenteil, und das ist kein Wackeln, sondern der Weg — die Zusage
  // ist die FORM (beide meinen den Menschen), nicht die Uebereinstimmung.
  ok(t.targets.how === "person-devices" && a.targets.how === "person-devices",
     `Termin und Aufgabe: dieselbe Ziel-Menge seit 1967b (${t.targets.how} / ${a.targets.how})`);
  ok(gleich(t.offline, a.offline), "dieselbe Antwort auf Offline");
  ok(!gleich(t.wake.kind, a.wake.kind), "verschiedene Weck-Sorte");
  ok(gleich(t.durability, a.durability), "DIESELBE Haltbarkeit (1645a)");
  ok(!gleich(t.mirror.pots, a.mirror.pots), "verschiedene Toepfe");

  const spalten = SPALTEN;
  const verschieden = spaltenDiff(t, a);
  ok(verschieden.length === 2 && !verschieden.includes("targets"),
     `zwei von fuenf Spalten verschieden — Weckruf und Toepfe (${verschieden.join(", ")})`);
  ok(!verschieden.includes("durability"),
     "und die Haltbarkeit ist NICHT darunter (1645a)");
  ok(!verschieden.includes("targets"),
     "und die Ziel-Menge seit 1967b auch nicht mehr");

  // Und die Gegenprobe, dass dieser Vergleich ueberhaupt Unterschiede SEHEN
  // kann: eine Zeile gegen sich selbst ist in null Spalten verschieden, gegen
  // eine dritte Sorte in mehr als dreien. Ohne das hiesse die 3 vielleicht nur,
  // dass `ohneProsa` alles wegwirft.
  ok(spalten.filter((s) => !gleich(t[s], t[s])).length === 0,
     "Gegenprobe: eine Zeile gegen sich selbst ist nirgends verschieden");
  ok(spalten.filter((s) => !gleich(t[s], DELIVERY_RULES.call[s])).length === 5,
     "Gegenprobe: gegen den Anruf ist der Termin in ALLEN fuenf Spalten verschieden");

  // UND WELCHE Haltbarkeit es ist — nicht nur, dass sie gleich ist. Zwei Zeilen,
  // die BEIDE auf `after-failed-send`/`own-send-ok` faellen, waeren hier auch
  // gleich; die Zusage ist die HALTBARE Form, nicht die Uebereinstimmung.
  ok(a.durability.parkAt === "before-send" && t.durability.parkAt === "before-send",
     "beide merken VOR dem Senden vor");
  ok(a.durability.clearedBy === "ack" && t.durability.clearedBy === "ack",
     "beide warten auf die Empfangs-Quittung, nicht auf den eigenen Sende-Erfolg");
  ok(t.durability.sendHistory === "upfront" && t.durability.resend === "flush+delta",
     "und der Termin fuehrt eine Sende-Historie samt Delta-Nachlieferer");

  // DIE RICHTUNG, DIE JETZT ZAEHLT. Bis 1758 stand hier der Kreis-Chat als
  // Gegenprobe („er traegt die alte Form noch"); er traegt sie nicht mehr. An
  // seine Stelle tritt der Kreis-BEREICH: er merkt ebenfalls vor dem Senden vor,
  // raeumt aber auf den eigenen Sende-Erfolg hin — fuer ihn gibt es keine
  // Empfangs-Quittung (benannte Restflaeche in Card 0.57). Die Tabelle sagt also
  // weiterhin nicht ueberall dasselbe, und der Unterschied sitzt jetzt in der
  // Spalte, in der er hingehoert.
  // 1758l: und der Kreis-Bereich hat inzwischen auch eine Quittung; an seine
  // Stelle trat der Familien-Punkt. 1975: auch er wartet jetzt — aber JE ZIEL
  // (`ack-if-acknowledged`), und darin unterscheidet er sich vom Termin, der
  // auf jede Gegenseite wartet. Die Gegenprobe ist damit eine Spalte weiter
  // gerueckt, statt zu verschwinden.
  const punkt = DELIVERY_RULES["family-reward"];
  ok(punkt.durability.clearedBy === "ack-if-acknowledged",
     "Gegenprobe: der Familien-Punkt entscheidet je Ziel — die Tabelle sagt nicht ueberall dasselbe (1975)");
  ok(!gleich(t.durability, punkt.durability),
     "und der Termin unterscheidet sich von ihm");
}

// ── Abschnitt 7: warum die DREI Rueckzuege EIGENE Zeilen sind ──────────────
//
// DER MASSSTAB (Entscheidung 1661m): ein Rueckzug teilt die Zeile seiner
// Einladung nur, wenn er sich in KEINER Spalte von ihr unterscheidet.
//
// SEIT 1645a SIND ES DREI STATT ZWEI, und das ist der Beleg, dass der Massstab
// MISST statt zu beschreiben. Die Termin-Absage teilte die Zeile ihrer Einladung
// zu Recht — beide waren gleich schlecht gehalten. Sobald die Einladung einen
// Delta-Nachlieferer bekam, den die Absage nicht haben kann (nach dem Loeschen
// fehlt der Termin, aus dem sie sich rekonstruieren liesse), fielen sie
// auseinander. Eine Zeile mehr, weil eine Spalte sich geaendert hat — nicht,
// weil jemand die Einteilung neu empfunden hat.
//
// GEMESSEN WIRD DIE BEZIEHUNG, NICHT DER WERT (1575f). „Alle drei weichen ab"
// waere auch dann wahr, wenn sie in der falschen Spalte abwichen. Gefragt wird
// darum nach der abgeleiteten MENGE der abweichenden Haltbarkeits-Felder und
// danach, in welche RICHTUNG die Abweichung zeigt.
{
  const PAARE = [
    { name: "Aufgabe", einladung: "task", rueckzug: "task-revoke" },
    { name: "Liste", einladung: "task-list", rueckzug: "task-list-revoke" },
    { name: "Termin", einladung: "calendar", rueckzug: "calendar-revoke" },
  ];

  // (1) Die Vorbedingung des Maszstabs: es gibt ueberhaupt einen Unterschied,
  //     und er sitzt in der HALTBARKEIT — nicht nur im Weckruf. Waere er null,
  //     gehoerten sie in EINE Zeile.
  for (const paar of PAARE) {
    const e = DELIVERY_RULES[paar.einladung];
    const r = DELIVERY_RULES[paar.rueckzug];
    const d = spaltenDiff(e, r);
    ok(d.length > 0,
       `${paar.name}: Einladung und Rueckzug weichen ueberhaupt voneinander ab (${d.join(", ")})`);
    ok(d.includes("durability"),
       `${paar.name}: und der Unterschied sitzt in der HALTBARKEIT — nicht nur im Weckruf`);
  }

  // (2) Die Gegenprobe zum Maszstab: der Fall, in dem er zur ANDEREN Antwort
  //     fuehrt. Die Momente-Ruecknahme weicht in KEINER Spalte ab — ihr
  //     Unterschied steckt allein in `onRevoke` —, also hat sie keine eigene
  //     Zeile. Ohne diesen Halt hiesse (1) nur, dass irgendetwas irgendwo
  //     abweicht. (Bis 1645a stand hier die Termin-Absage; sie ist die
  //     Gegenprobe zur Gegenprobe: derselbe Massstab, andere Antwort, weil sich
  //     eine Spalte geaendert hat.)
  ok(!("group-moment-revoke" in DELIVERY_RULES),
     "Gegenprobe: die Momente-Ruecknahme hat KEINE eigene Zeile");
  ok(DELIVERY_RULES["group-moment"].wake.onRevoke !== null,
     "…weil sie in der Zeile des Moments schon einen Platz hat (`onRevoke`)");

  // (3) DIE ABGELEITETE MENGE, und sie ist bei allen drei DIESELBE: ein Rueckzug
  //     kann keinen Delta-Nachlieferer haben, also faellt mit ihm auch die
  //     Vorab-Marke in der Sende-Historie weg, der er etwas ersparen wuerde.
  //     Genau ZWEI Felder, und welche.
  for (const paar of PAARE) {
    const felder = haltbarkeitDiff(DELIVERY_RULES[paar.einladung], DELIVERY_RULES[paar.rueckzug]).sort();
    ok(JSON.stringify(felder) === JSON.stringify(["resend", "sendHistory"]),
       `${paar.name}: der Unterschied sind genau Sende-Historie und Nachlieferer (${felder.join("+") || "keiner"})`);
  }

  // (4) UND DIE RICHTUNG, damit eine Vertauschung der beiden Zeilen nicht
  //     durchgeht: die EINLADUNG hat den Nachlieferer, nicht der Rueckzug. Eine
  //     Vertauschung traegt dieselben Werte und erfuellt das nicht.
  for (const paar of PAARE) {
    const e = DELIVERY_RULES[paar.einladung];
    const r = DELIVERY_RULES[paar.rueckzug];
    ok(e.durability.resend === "flush+delta" && r.durability.resend === "flush",
       `${paar.name}: die Einladung hat den Delta-Nachlieferer, der Rueckzug nicht — nicht umgekehrt`);
    ok(e.durability.sendHistory !== false && r.durability.sendHistory === false,
       `${paar.name}: und die Sende-Historie fuehrt die Einladung, nicht der Rueckzug`);
  }

  // (5) WARUM ES DREI ZEILEN SIND UND NICHT EINE GEMEINSAME `*-revoke`: die drei
  //     unterscheiden sich UNTEREINANDER, obwohl alle „Rueckzug" heiszen. Seit
  //     1645d nicht mehr in der Haltbarkeit (die ist bei allen dreien dieselbe
  //     und das ist Absicht), sondern im TOPF, unter dem sie auf den eigenen
  //     Geraeten reisen. Genau das koennte still zusammenfallen.
  const rueckzuege = PAARE.map((x) => x.rueckzug);
  for (let i = 0; i < rueckzuege.length; i++) {
    for (let j = i + 1; j < rueckzuege.length; j++) {
      const d = spaltenDiff(DELIVERY_RULES[rueckzuege[i]], DELIVERY_RULES[rueckzuege[j]]);
      ok(d.length > 0,
         `${rueckzuege[i]} und ${rueckzuege[j]} sind untereinander verschieden (${d.join(", ")})`);
    }
  }
  // Und WORIN: jeder Rueckzug reist im Topf SEINER Einladung. Eine Vertauschung
  // der drei Zeilen erfuellt das nicht — sie truege dieselben drei Topf-Listen,
  // nur am falschen Rueckzug.
  for (const paar of PAARE) {
    ok(gleich(DELIVERY_RULES[paar.einladung].mirror, DELIVERY_RULES[paar.rueckzug].mirror),
       `${paar.name}: der Rueckzug reist im Topf SEINER Einladung (${DELIVERY_RULES[paar.rueckzug].mirror.pots?.join("+")})`);
  }

  // (6) UND DIE HALTBARKEIT, DIE ALLE DREI TEILEN — das ist die 1645-Zusage in
  //     ihrer schaerfsten Form: kein Rueckzug glaubt mehr seinem eigenen
  //     Sende-Erfolg. Mit Gegenprobe, dass die Tabelle das nicht ueberall sagt.
  for (const paar of PAARE) {
    const r = DELIVERY_RULES[paar.rueckzug];
    ok(r.durability.parkAt === "before-send" && r.durability.clearedBy === "ack",
       `${paar.name}-Rueckzug: vorgemerkt vor dem Senden, geraeumt von der Empfangs-Quittung`);
  }
  // 1975: der Familien-Punkt wartet jetzt auch — aber je Ziel, nicht auf jede
  // Gegenseite. Genau darin liegt die Gegenprobe: die Zusage oben („geraeumt von
  // der Empfangs-Quittung") gilt fuer ihn NICHT unbedingt.
  ok(DELIVERY_RULES["family-reward"].durability.clearedBy === "ack-if-acknowledged",
     "Gegenprobe: der Familien-Punkt entscheidet je Ziel — die Zusage oben ist keine Tautologie");

  // (7) KEIN ZWEITER ORT FUER DIESELBE AUSKUNFT. `onRevoke` der Einladung sagt,
  //     WOMIT ein Rueckzug dieser Sorte weckt; die eigene Zeile sagt es noch
  //     einmal in ihrem `kind`. Zwei Antworten auf eine Frage laufen
  //     auseinander, sobald jemand eine davon anfasst — also werden sie hier
  //     aneinandergebunden, statt eine zu loeschen: eine geloeschte liesze einen
  //     Aufrufer, der weiter `revoke: true` gibt, STILL ohne Weckruf dastehen.
  for (const paar of PAARE) {
    ok(DELIVERY_RULES[paar.rueckzug].wake.kind === DELIVERY_RULES[paar.einladung].wake.onRevoke,
       `${paar.name}: Rueckzugs-Zeile und \`onRevoke\` der Einladung sagen dasselbe (${DELIVERY_RULES[paar.rueckzug].wake.kind})`);
    // Und ein Rueckzug kennt selbst keinen — sonst gaebe es eine Ruecknahme der
    // Ruecknahme, die niemand sendet.
    ok(DELIVERY_RULES[paar.rueckzug].wake.onRevoke === null,
       `${paar.name}-Rueckzug kennt selbst keinen Rueckzug`);
  }
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
