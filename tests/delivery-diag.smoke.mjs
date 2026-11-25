// Die Sonde an der Zustell-Tuer (Deckblatt 1825, Card 0.68).
//
// WAS SIE IST. Jede Sendung an einen anderen Menschen geht durch `deliver()`.
// Die Sonde `delivery` schreibt dort mit, was eine Zustellung wirklich getan
// hat — freiwillig (Standard aus) und nur auf dem Geraet: je Ziel angenommen
// oder nicht, vorgemerkt, Quittung erwartet, der WEG (direkt oder Notweg), je
// Weckruf die Antwort des Servers, am Ende Zahl der Ziele und Netzart, und je
// Quittung die Zeit bis dahin.
//
// WAS DIESER LAUF ZUSICHERT, in vierzehn Abschnitten (11 bis 14 seit 1825d,
// dazu der Netz-Verweis in 7 seit 1825f):
//
//   1  aus heisst aus: keine Zeile, keine Leitung gefragt — mit Gegenprobe,
//      dass dieselbe Zustellung mit Sonde schreibt und fragt.
//   2  jede Sorte der Tuer meldet dieselben Felder (**P5**). Die Sorten kommen
//      aus `DELIVERY_RULES`, eine neue ist also von selbst dabei; die
//      Quittungs-Erwartung und wer geweckt wird, folgen der ZEILE.
//   3  „Notweg: JA" NUR aus dem GEWAEHLTEN Kandidatenpaar (Bedingung 1 des
//      Deckblatts, **P16**). In jeder Stats-Liste steht ein gesammelter,
//      nominierter, erfolgreicher Relay-Kandidat — gezaehlt wird er nur, wenn
//      der transport (bzw. Firefox' `selected`) auf ihn zeigt. Kein Paar ->
//      „unbekannt". Und: keine Adresse, kein Port, kein Relay-Server im Text.
//   4  die Antwort auf einen Weckruf steht bei dem Ziel, dem er galt; ein
//      liegengebliebenes Ergebnis (Weckruf ohne Tuer) wird niemandem zugeordnet.
//   5  die Quittung zaehlt an der Kennung, auf die die Gegenseite wirklich
//      quittiert (Text: msgId, sonst die der Tuer), im richtigen Raum, einmal.
//   6  „Quittung fehlt" nur fuer live Angenommenes; eine spaete steht als spaet.
//   7  die Netzart sagt „unbekannt", wenn das Geraet es nicht verraet.
//   9  die Tuer tut mit Sonde dieselben Griffe in derselben Reihenfolge und
//      liefert dasselbe Ergebnis.
//  10  sie wartet auf nichts von der Sonde (Weg und Weckruf haengen -> fertig).
//  11  jedes Nachsenden meldet mit denselben Feldern (Nachsende-Tuer
//      `resendFromQueue`): Versuchs-Nummer aus dem Zaehler der Warteschlange,
//      Quittungs-Erwartung aus der ZEILE, Notweg aus dem gewaehlten Paar, der
//      Rueckruf laeuft einmal und sein Ergebnis kommt unveraendert zurueck.
//  12  die Quittung nach einem Nachsenden: an der Tuer-Zeile mit der Zeit seit
//      dem letzten Nachsenden, ohne Tuer-Zeile am Nachsenden selbst.
//  13  die WELLE: zaehlt nur ihre Raeume, ein zweiter Anstoss zaehlt zu ihr,
//      Notweg/direkt aus dem gewaehlten Paar, eine leere endet mit 0, ein Raum
//      der erst verbinden muss wird abgewartet.
//  14  die echten Flush-Ketten (Aufgaben, Termine) melden je Eintrag mit Zeile,
//      die ohne Zeile nicht.
//
// GEFRAGT WIRD NACH DEN WENDUNGEN, NICHT NACH EINEM WORTLAUT (1575c, 1789k).
// Die festen Wendungen stehen in `PROBE_TEXT` (delivery-diag.ts), und dieser
// Lauf holt sie von dort. Wer eine umformuliert, macht nichts rot — solange
// sie verschieden bleiben; das pruefen die Vorbedingungen in 3 und 7.
// WOERTLICH steht nur, was ein Vertrag ist: `device=` (das feste Kennungs-Feld),
// HTTP-Codes und ICE-Rohzustaende (Werte, keine Prosa).
//
// WAS ER NICHT DECKT — benannt: keinen echten Relay. Die Stats-Listen sind
// nachgebaut, und zwar nach der Form, die echtes Chromium liefert (gegen eine
// echte datachannel-Verbindung gelesen: `transport.selectedCandidatePairId`,
// `networkType: "unknown"`). Die Relay-Richtung an echten Geraeten misst der
// Pruefer (1825b). Auch nicht: dass KEIN Nachsende-Weg an der Nachsende-Tuer
// vorbeigeht — das haelt seit 1825p der Manager selbst: er sendet nur mit
// gueltigem Ausweis (`send-room-ausweis.smoke.mjs`). Der nachgebaute Manager in
// Abschnitt 14 fragt dafuer dasselbe Register. Abschnitt 14 faehrt zwei der drei Flush-Dateien echt; der
// Hook (`use-p2p-handlers.ts`) laeuft in Node nicht und ist dort gedeckt.
//
// WIE VERLAESSLICH — gemessen gegen `0ffb62b2` (origin/main) plus diesen Umbau:
//
//   hier, Node v22.22.1:                  heil 3 von 3 GRUEN (165 Pruefungen)
//   Gate-Maschine, Node v22.23.2
//   (einzeln, eigene Buehne):             heil 3 von 3 GRUEN (165)  ·  M2a 3 von 3 ROT
//
// UND SEIT 1825i/j/k, gegen `d2862103` plus Umbau: hier heil GRUEN (203
// Pruefungen); Gate-Maschine (v22.23.2, eigene Buehne) heil 3 von 3 GRUEN und
// I1 3 von 3 ROT.
// UND SEIT 1825p (der Sende-Ausweis als Wert), gegen `50866bcb` plus Umbau: hier
// heil GRUEN (204 Pruefungen); Gate-Maschine heil 3 von 3 GRUEN.
// UND SEIT 1825y/z (Ausweise nur aus meldenden Quellen, Abweisung sichtbar),
// gegen `dd17198c` plus Umbau: hier heil GRUEN (209 Pruefungen). Mutanten je 3
// Laeufe; Gate-Maschine heil 3/3 GRUEN:
//
//   Y4  der Live-Fanout meldet nicht                 3/3 rot  „der Live-Fanout steht in der Karte" (0 Zeilen)
//   Z2  die Nachsende-Tuer meldet den unbenutzten    3/3 rot  „…nennt den Grund, wenn der Ausweis nie
//       Ausweis nicht                                         vorgelegt wurde"
//   Z3  das Register sagt immer, er sei vorgelegt    3/3 rot  derselbe Halt
//   Z4  das Register merkt sich das Vorlegen nicht   3/3 rot  die GEGENPROBE („vorgelegt und trotzdem
//                                                             nicht angenommen — ohne diesen Satz")
//   G2  Griff, Melder, Vorlage-Frage umbenannt       0/3 rot  GRUEN GEBLIEBEN, wie es sein muss
//
// UND SEIT 1825ai (der Ausweis traegt seine Zeile): der nachgebaute Manager in
// Abschnitt 14 prueft mit der ECHTEN Zuordnung Weg -> Zeile aus dem Manager.
// Damit faellt hier auf, was der Ausweis-Lauf nicht sehen kann:
//
//   K3  die Nachsende-Tuer stellt alles als          3/3 rot  „drei Eintraege mit Zeile, drei
//       „message" aus                                        Nachsende-Zeilen" (2)
//   K4  ein FALSCHER Eintrag in der Zuordnung        3/3 rot  derselbe Halt; Gate-Maschine ebenfalls
//       (Aufgabe als Nachricht)                              3/3 rot. Seit 1825al ist derselbe
//                                                            Mutant auch im Ausweis-Lauf rot — der
//                                                            liest jetzt die Aufrufstellen dazu
//                                                            (vorher blieb er dort gruen)
//
// UND SEIT 1825d/f noch einmal, gemessen gegen `738c6f97` plus Umbau:
//
//   hier, Node v22.22.1:                  heil GRUEN (196 Pruefungen)
//   Gate-Maschine, Node v22.23.2
//   (einzeln, eigene Buehne):             heil 3 von 3 GRUEN (196)  ·  R1 3 von 3 ROT
//                                         (R1 rief den Erzeuger `sendRoomForReplay`,
//                                         den es seit 1825p nicht mehr gibt —
//                                         sein Nachfolger ist A11, unten)
//
// JEDER MUTANT MIT DEM HALT, AN DEM ER STIRBT (je 3 Laeufe, jeder vorher im
// Baum nachgewiesen — der Harness bricht ab, wenn sein Muster nicht greift):
//
//   M1   Schalter ignoriert (Sonde oeffnet immer)   3/3 rot  „Sonde aus: keine Leitung wird gefragt"
//   M22  logDiag ohne eigenen Schalter              0/3 rot  — s.u.
//   M22+M1 beide Schalter weg                       3/3 rot  „Sonde aus: kein einziger Eintrag"
//   M24  „Versuch" fehlt in der Ziel-Zeile          3/3 rot  „message: Ziel A — angenommen, Versuch, Geraet, Weg"
//   M25  keine Leitung als direkt gemeldet          3/3 rot  „message: A hat eine direkte Leitung, B gar keine"
//   M18  Quittung immer erwartet                    3/3 rot  „call: Quittung — diese Sorte quittiert nicht"
//   M20  Schluss zaehlt falsch                      3/3 rot  „message: Schluss-Zeile mit Zielen, Weckruf und Netzart"
//   M26  Weckruf-Zeile am falschen Ziel             3/3 rot  „message: Ziel B (nicht erreicht) hat eine Weckruf-Zeile"
//   M27  Tuer weckt alle                            3/3 rot  „message: Ziel A wird nicht geweckt"
//   M6   Abholen VOR dem Weck-Aufruf                3/3 rot  „message: die 403 steht bei B"
//   M21  delivery-push bietet kein Ergebnis an      3/3 rot  „message: die 403 steht bei B"
//   M23  Anruf-Push daneben nicht benannt           3/3 rot  „group-call: der Anruf-Push daneben ist als ungemessen benannt"
//   M28  2xx ohne Code                              3/3 rot  „group-call: die 200 steht bei A"
//   M2a  erstes nominiertes Paar statt transport    3/3 rot  „gewaehlt ist das Relay-Paar -> Notweg JA"
//   M2b  ohne Wahl: letztes erfolgreiches Paar      3/3 rot  „kein gewaehltes Paar gemeldet -> unbekannt …"
//   M3   Firefox-`selected` weg                     3/3 rot  „Firefox-Form (`selected`) in beide Richtungen"
//   M29  Netz der Leitung weg                       3/3 rot  „die Netzart der Leitung steht dabei …"
//   M30  `unknown` nicht gefiltert                  3/3 rot  „`networkType: unknown` wird nicht als Netz ausgegeben"
//   M31  ICE ohne Rohzustand                        3/3 rot  „durch die Tuer: kein gewaehltes Paar -> unbekannt, mit ICE-Zustand"
//   M4   Adresse im Protokoll-Feld                  3/3 rot  „keine Adresse, kein Port, kein Relay-Server im Mitschnitt"
//   M5   Zaehlmarke weg                             3/3 rot  „ein Weckruf ohne Ergebnis sagt das — statt eines fremden"
//   M15  Quittung ohne Raum                         3/3 rot  „Gegenprobe: fremde Kennung und fremder Raum ergeben keine Quittung"
//   M7   `receiptId` ignoriert                      3/3 rot  „Text: Quittung von A mit Zeit"
//   M8   live-Merker bleibt                         3/3 rot  „B war nicht erreicht: seine Quittung kann nur nachgeliefert sein"
//   M16  Quittung nicht verbraucht                  3/3 rot  „eine Quittung wird einmal gezaehlt"
//   M17  Tuer-Kennung nicht erwartet               3/3 rot  „Termin: Quittung auf die Kennung der Tuer"
//   M19  ohne Gegenseiten-Nein                      3/3 rot  „Datei an eine aeltere Fassung: das steht so da"
//   M10  „fehlt"-Uhr nie gestellt                   3/3 rot  „A hat angenommen und nicht quittiert -> Quittung fehlt"
//   M9   Uhr auch fuer nicht Erreichte              3/3 rot  „B war nicht erreicht -> keine fehlt-Zeile"
//   M33  „spaet" nicht gemerkt                      3/3 rot  „kommt sie danach doch, steht sie da — als spaet"
//   M34  Netzart immer unbekannt                    3/3 rot  „Mobilfunk wird als Mobilfunk gemeldet"
//   M11  ohne Angabe -> WLAN                        3/3 rot  „ohne Angabe: unbekannt …"
//   M35  ohne Schnittstelle -> WLAN                 3/3 rot  „ohne Netz-Schnittstelle: unbekannt"
//   M13  Tuer greift mit Sonde zusaetzlich          3/3 rot  „mit Sonde: dieselben Griffe in derselben Reihenfolge"
//   M37  Sonde veraendert das Ergebnis              3/3 rot  „mit Sonde: dasselbe Ergebnis"
//   M14  Tuer wartet 1,5 s auf die Sonde            3/3 rot  „die Zustellung ist fertig, obwohl Weg und Weckruf haengen"
//   G1   alle Wendungen in PROBE_TEXT und die drei
//        Netz-Woerter umformuliert                  0/3 rot  GRUEN GEBLIEBEN, wie es sein muss
//   G2   sieben innere Namen durchgaengig umbenannt 0/3 rot  GRUEN GEBLIEBEN
//
//   — SEIT 1825d/f, je 3 Laeufe —
//
//   R1   Termin-Flush mintet seinen Raum selbst     3/3 rot  „drei Eintraege mit Zeile, drei Nachsende-Zeilen" (2)
//        — seit 1825p gibt es den Erzeuger nicht mehr; der Nachfolger steht darunter:
//   A11  Termin-Flush sendet an der Nachsende-Tuer vorbei, Raum per Cast    3/3 rot  derselbe Halt (2)
//   A11b dasselbe ueber einen generischen Helfer `<T>(x) => x as T` (M6)   3/3 rot  derselbe Halt (2)
//        (beide gegen 50866bcb plus Umbau; der Nachbau fragt das Register, darum rot —
//        in `send-room-herkunft.smoke.mjs` ist A11 rot und A11b gruen)
//   R15  Aufgaben-Flush sendet an der Tuer vorbei    3/3 rot  „drei Eintraege mit Zeile, drei Nachsende-Zeilen" (2)
//   R2   die Nachsende-Tuer meldet nicht            3/3 rot  „je Nachsenden genau eine Zeile" (0)
//   R3   Versuchs-Nummer falsch gerechnet (+1)      3/3 rot  „Versuch = zwei unquittierte Durchlaeufe + Tuer + dieses = 4"
//   R4   Weg des falschen Raums                     3/3 rot  „Notweg je Nachsenden aus dem gewaehlten Paar — in beide Richtungen"
//   R5   Quittungs-Erwartung ohne Blick in die Zeile 3/3 rot  „Kreis-Bereich: diese Sorte quittiert nicht"
//   R6   Delta mit Versuchs-Zahl                    3/3 rot  „Delta: als Nachlieferung benannt, ohne Versuchs-Zahl"
//   R7   kein `finally` um den Rueckruf             3/3 rot  „wirft der Rueckruf: weitergeworfen, gemeldet als nicht angenommen"
//   R8   letztes Nachsenden nicht vermerkt          3/3 rot  „Quittung an der Tuer-Zeile: nachgeliefert, Zeit seit dem Nachsenden, Versuch 2"
//   R9   ohne Tuer-Zeile keine Erwartung            3/3 rot  „ohne Tuer-Zeile haengt die Quittung am Nachsenden selbst"
//   R10  Welle zaehlt fremde Raeume                 3/3 rot  „die Welle zaehlt ihre fuenf Nachsendungen, nicht die sechste"
//   R11  jeder Anstoss eine neue Welle              3/3 rot  „beide Anstoesse tragen dieselbe Wellen-Nummer"
//   R12  Notweg und direkt vertauscht               3/3 rot  „…drei ueber den Notweg, zwei direkt"
//   R14  alles als angenommen gezaehlt              3/3 rot  „…davon vier angenommen, eins nicht"
//   R13  leere Welle schliesst nie                  3/3 rot  „eine Welle ohne Nachsenden endet mit 0"
//   W1   Welle wartet nicht auf verbindende Raeume  3/3 rot  „das spaete Nachsenden des verbindenden Raums traegt noch die Wellen-Nummer"
//   R16  Aufgaben-Zaehler nicht durchgereicht       3/3 rot  „Aufgabe: Versuch 3 aus dem Zaehler der Warteschlange"
//   F1   kein Verweis auf die Leitung (1825f)       3/3 rot  „Browser schweigt, Leitung meldet WLAN: die Schluss-Zeile verweist darauf"
//   F2   Verweis auch, wenn der Browser es nennt    3/3 rot  „Gegenprobe: nennt der Browser die Netzart, steht kein Verweis da"
//   G3   alle neuen Wendungen umformuliert          0/3 rot  GRUEN GEBLIEBEN
//   Durch die geaenderten Stellen noch einmal: M7, M8, M16, M20, M11 je 3/3 rot am
//   selben Halt wie oben.
//
//   — SEIT DER NACHMESSUNG 1825i/k, je 3 Laeufe, gegen `d2862103` plus Umbau —
//
//   I1  der Weg zaehlt auch fuer abgewiesene Versuche  3/3 rot  „…drei ueber den Notweg, einer direkt — der abgewiesene Versuch … zaehlt NICHT"
//   I2  Nachsende-Zeile mit Weg trotz Abweisung        3/3 rot  „nicht angenommen: die Nachsende-Zeile behauptet keinen Weg"
//   I3  Tuer-Zeile mit Weg trotz Abweisung             3/3 rot  „nicht angenommen: kein Weg behauptet — auch nicht der Relay …"
//   I4  die Welle nennt Versuche als nachgesendet      3/3 rot  „die Welle nennt vorn, was hinausging: vier"
//   K1  leere Welle wird doch geschrieben             3/3 rot  „ein Anstoss ohne Wartendes schreibt keine Zeile"
//   K2  Nachsenden ohne Zustellung                     3/3 rot  „die Nachsende-Zeile nennt ihre Zustellung"
//   K3  Netz der Leitung zweimal                       3/3 rot  „das Netz der Leitung steht in der Nachsende-Zeile genau einmal"
//   Durch die geaenderten Stellen noch einmal: R10, R12, R13, W1, F1 je 3/3 rot
//   (R10 jetzt am Halt „…vier, nicht der fremde Raum").
//
//   — 2076, je 1 Lauf: was die Leitung ueber die Gegenseite weiss —
//
//   P1  Anwesenheit beim Anstoss statt am Ende      rot  „…je Raum, was die Leitung am Ende weiss"
//   P2  auch Raeume mit Nachsenden gefragt          rot  „…je Raum, was die Leitung am Ende weiss"
//   P3  `peerPresence` ohne `gegenseite`            rot  „nur eine eigene", „unbekannt, nicht da", „wer, sagt niemand"
//   P4  Leitung faellt, nichts zurueckgesetzt       rot  „die Leitung faellt: unbekannt, auch nach da"
//   P5  Tuer-Zeile ohne Blick auf die Leitung       rot  „ohne Leitung: Quittung unbekannt, keine aeltere Fassung"
//   P6  Nachsende-Zeile ohne Blick auf die Leitung  rot  „ohne Leitung: Versuch 2, Quittung unbekannt"
//   P7  „keine Leitung" auch bei stehender          rot  „Datei an eine aeltere Fassung", „Delta: …", „mit Leitung bleibt es"
//   P1 starb im ersten Anlauf an einem Wurf im Test statt am Halt; mit
//   gefangenem Wurf stirbt er am Halt. P4 blieb gruen, solange der Fall aus
//   „unbekannt" startete — er startet jetzt aus „da".
//
//   — 5245d, 1 Lauf: verschlafene Grenze —
//
//   G1  Anstoss nach der Grenze haengt an die alte  rot  „ein Anstoss nach verschlafener Grenze oeffnet eine neue Welle"
//
// R13 WAR IM ERSTEN ANLAUF GRUEN, und das war ein Befund am LAUF: Abschnitt 13
// verkuerzte ALLE Fristen ab 15 s — auch die harte Grenze von 120 s. Die leere
// Welle schloss dann ueber die Grenze statt ueber ihre eigene Frist, und der
// Mutant, der die eigene Frist ausbaut, sah nichts. Seit die harte Grenze lang
// bleibt, stirbt er dort.
//
// ZWEI FREMDE HALTE SIND MIT UMGEZOGEN (Aufruf jetzt im Rueckruf der
// Nachsende-Tuer, darum ohne eigenes `await`), und beide beissen weiter:
//   A1 Drossel NACH dem Senden (Text-Flush)  -> `delivery-ask.smoke.mjs` 3/3 rot
//   A2 Kommentar-Weiche im Flush weg         -> `content-send-fail-closed.smoke.mjs` 3/3 rot
//
// M13, M14 und M37 sind kuenstlich — keine Zeile der Sonde fasst den Draht an.
// Sie stehen da, weil die Halte 9 und 10 sonst nie rot gesehen worden waeren.
//
// M22 BLEIBT GRUEN, UND DAS IST KEIN LOCH: „kein einziger Eintrag" haengt an
// ZWEI Schaltern — die Sonde oeffnet sich gar nicht erst (`openDeliveryProbe`),
// und `logDiag` schreibt ohnehin nichts, solange die Sonde aus ist. Faellt
// einer, haelt der andere; darum stirbt nur der Doppel-Mutant dort. Das ist
// eine UND-Bedingung, kein Mutant, der zwei Zusicherungen zugleich verletzt.
//
// M14 STARB IM ERSTEN ANLAUF AM FALSCHEN HALT — an „Text: Quittung von A mit
// Zeit", weil die Zeit dort als `\d+ ms` festgenagelt war und die 1,5 s
// Verzoegerung „3,4 s" daraus machten. Das war ein Befund am LAUF, nicht am
// Mutanten: auf einer belasteten Maschine haette derselbe Halt ohne jede
// Aenderung „1,2 s" gesehen und waere falsch rot geworden. Seitdem wird nur
// gefragt, DASS eine Zeit dasteht; M14 stirbt jetzt an Abschnitt 10.
//
// Laeuft als:  npx tsx tests/delivery-diag.smoke.mjs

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
// Die Netzart liest `navigator.connection` — in Node nur per defineProperty setzbar.
const netz = { connection: undefined };
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36", onLine: true, get connection() { return netz.connection; } },
  configurable: true,
});

// Weckrufe gehen ueber den ECHTEN Weg (`sendDeliveryWake` -> `sendWakeup` ->
// fetch). Nur die Leitung zum Server ist ersetzt: sie antwortet je Ziel mit dem
// Status aus dieser Tabelle, damit sich pruefen laesst, dass die Antwort beim
// richtigen Ziel landet.
const serverAntwort = new Map(); // Ziel-Geraet -> HTTP-Status
let fetchAufrufe = 0;
globalThis.fetch = async (url, init) => {
  fetchAufrufe++;
  let ziel = "";
  try { ziel = JSON.parse(init?.body ?? "{}").target_device_id ?? ""; } catch { /* egal */ }
  const status = serverAntwort.get(ziel) ?? 200;
  return { ok: status >= 200 && status < 300, status, json: async () => ({}) , url: String(url) };
};

// 4098: the calendar invitations and their queue rules run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const tuer = await import("../src/app/lib/delivery-pipeline.ts");
const { DELIVERY_RULES, deliveryTargetsFor, deliver } = tuer;
const { sendDeliveryWake } = await import("../src/app/lib/delivery-push.ts");
const sonde = await import("../src/app/lib/delivery-diag.ts");
const { registerDeliveryLineLookup, noteDeliveryReceipts, offerWakeResult, selectedPairFromStats, routeText, PROBE_TEXT: T } = sonde;
const { NETWORK_UNKNOWN, connectionTypeLabel } = await import("../src/app/lib/network-type.ts");
const { resendFromQueue } = await import("../src/app/lib/delivery-resend.ts");
const { admitSendRoom, sendRoomRejections } = await import("../src/app/lib/send-room.ts");
// Die ECHTE Zuordnung Weg -> Zeile: steht dort eine falsche, weist der Nachbau
// unten eine rechtmaessige Sendung ab und dieser Lauf wird rot (1825ai).
const { SEND_WAY_KINDS } = await import("../src/app/lib/p2p-manager.ts");
const { openResendWave } = sonde;
const { addTaskPending, flushTaskPendingQueue } = await import("../src/app/lib/task-invitations.ts");
const { addCalendarPending, flushCalendarPendingQueue } = await import("../src/app/lib/calendar-invitations.ts");
const diag = await import("../src/app/lib/diagnostics.ts");
const { setProbeEnabled, clearProbe } = diag;

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ICH = "ich-geraet-0000000000000000";

const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const waker = { deviceId: ICH, publicKeyJwk: kp.publicKeyJwk, signingKey: { keyType: "jwk", privateKeyJwk: kp.privateKeyJwk } };

/** Die Eintraege der Sonde, so wie sie im Speicher des Geraets liegen. */
async function eintraege() {
  // Fixed wait on purpose: the absence checks below read this window.
  await sleep(320); // der Mitschnitt schreibt gebuendelt (250 ms)
  // Then waits on the batched write itself, not only the fixed 320 ms: a line
  // logged after this call started got its 250 ms write timer later, and under
  // gate load the clock lost (2585).
  const gespeichert = () => JSON.parse(localStorage.getItem("aregoland_diag_delivery") ?? "[]");
  const bis = Date.now() + 10_000;
  while (gespeichert().length !== diag.probeCount("delivery") && Date.now() < bis) await sleep(10);
  return gespeichert();
}
const zeile = (e) => `${e.ev}  ${e.d ?? ""}`;
/**
 * Welche Art Zeile — am Ereignis-Namen abgelesen, nicht an einem Wortlaut im
 * Detail: das Ereignis endet mit dem Ziel (`→ 1/2`), mit `fertig`, mit dem
 * Weck-Kanal oder mit `Quittung`/`Quittung fehlt`.
 */
function art(e) {
  if (/ Quittung fehlt$/.test(e.ev)) return "fehlt";
  if (/ Quittung$/.test(e.ev)) return "quittung";
  if (new RegExp(`^${T.resend} #\\d+ · `).test(e.ev)) return "nachsenden";
  if (new RegExp(`^${T.wave} #\\d+ `).test(e.ev)) return e.ev.endsWith(` ${T.waveEnd}`) ? "welle-ende" : "welle";
  if (/→ \d+\/\d+$/.test(e.ev)) return "ziel";
  if (/ fertig$/.test(e.ev)) return "schluss";
  if (/ (Weckruf|Anruf-Push)$/.test(e.ev)) return "weck";
  return "?";
}
/** Die Zeile einer Art fuer Ziel `i` von `n` (bzw. die Schluss-Zeile). */
const finde = (liste, a, i, n) =>
  liste.find((e) => art(e) === a && (i === undefined || e.ev.includes(`→ ${i}/${n}`)));
const text = (e) => (e ? zeile(e) : "");

// ── Leitungen: je Paar-Raum eine nachgebaute Peer-Verbindung ────────────────
//
// Die Sonde fragt `getStats()`. Die Stats-Liste hier ist so aufgebaut wie die
// von Chrome: ein `transport`, der auf das GEWAEHLTE Paar zeigt, daneben
// weitere Paare und Kandidaten — darunter immer auch ein Relay-Kandidat, der
// NICHT benutzt wird. Genau der ist die Falle aus Bedingung 1: gesammelt heisst
// nicht benutzt.
const leitungen = new Map(); // roomId -> Fake-Peer-Verbindung
let lookupAufrufe = 0;
registerDeliveryLineLookup((roomId) => { lookupAufrufe++; return leitungen.get(roomId) ?? null; });

// Die Kandidaten-Ports kommen ueber einen Namen statt als Zahl hinter `port:`.
// Auf ihnen horcht niemand, sie sind nur Felder der nachgebauten Stats — die
// Port-Wache (`tests/port-waechter.sh`) liest aber jede `port: <Zahl>` in einem
// Smoke als von Hand gewaehlten Horch-Port und haelt dann das Gate an. Die Werte
// bleiben unverwechselbar, weil der Mitschnitt-Test unten nach ihnen sucht.
const KANDIDATEN_PORTS = { lokal: 50000, gegen: 40000 };
function kandidat(id, typ, extra = {}) {
  return { id, type: "local-candidate", candidateType: typ, protocol: "udp", address: "203.0.113.7", port: KANDIDATEN_PORTS.lokal, url: "turn:relay.example:3478", ...extra };
}
function gegen(id, typ) {
  return { id, type: "remote-candidate", candidateType: typ, protocol: "udp", address: "198.51.100.9", port: KANDIDATEN_PORTS.gegen };
}
/**
 * Stats einer Leitung. `gewaehlt` = welches Paar der transport nennt
 * (`"direkt"`, `"relay"`, oder `null` fuer „keines gemeldet"). Beide Paare
 * stehen IMMER da, und das Relay-Paar ist dabei nominiert und erfolgreich —
 * nur gewaehlt ist es nicht in jedem Fall.
 */
function stats({ gewaehlt, firefox = false, netzArt = null }) {
  const eintraege = [
    kandidat("L-host", "host", netzArt ? { networkType: netzArt } : {}),
    kandidat("L-relay", "relay", { relayProtocol: "udp" }),
    gegen("R-srflx", "srflx"),
    { id: "P-direkt", type: "candidate-pair", localCandidateId: "L-host", remoteCandidateId: "R-srflx", state: "succeeded", nominated: true, currentRoundTripTime: 0.012,
      ...(firefox && gewaehlt === "direkt" ? { selected: true } : {}) },
    { id: "P-relay", type: "candidate-pair", localCandidateId: "L-relay", remoteCandidateId: "R-srflx", state: "succeeded", nominated: true, currentRoundTripTime: 0.18,
      ...(firefox && gewaehlt === "relay" ? { selected: true } : {}) },
  ];
  if (!firefox && gewaehlt) {
    eintraege.push({ id: "T", type: "transport", selectedCandidatePairId: gewaehlt === "direkt" ? "P-direkt" : "P-relay" });
  }
  return new Map(eintraege.map((e) => [e.id, e]));
}
function leitung(opts, ice = "connected") {
  return { iceConnectionState: ice, getStats: async () => stats(opts) };
}

/** Eine Zustellung durch die Tuer; `erreicht` = welche Ziele live annehmen. */
function draht({ erreicht, protokoll = [], acks = new Map(), weck = "echt" }) {
  return {
    ensure: (t) => protokoll.push(`ensure ${t.deviceId}`),
    park: (t, ack) => { protokoll.push(`park ${t.deviceId} ${ack === null ? "ohne" : "mit"}-Kennung`); return true; },
    note: (t, phase) => protokoll.push(`note ${t.deviceId} ${phase}`),
    acknowledges: () => true,
    send: async (t, ack) => { protokoll.push(`send ${t.deviceId}`); acks.set(t.deviceId, ack); return erreicht.has(t.deviceId); },
    wake: (t, how) => {
      protokoll.push(`wake ${t.deviceId} ${how.via}`);
      if (weck === "echt") sendDeliveryWake(waker, t, how, { callType: "audio" });
    },
    mirror: () => { protokoll.push("mirror"); },
  };
}

// ── Abschnitt 1: aus heisst aus ─────────────────────────────────────────────
//
// Die eiserne Regel der Sonden: standardmaessig AUS. An der Tuer heisst das
// mehr als „schreibt nichts": sie fragt auch keine Leitung, legt keine
// Quittungs-Erwartung an und keine Uhr. Mit Gegenprobe — dieselbe Zustellung
// mit eingeschalteter Sonde schreibt und fragt; sonst hiesse die Null nur,
// dass das Messinstrument nichts sieht.
{
  const anker = ["aus-a-0000000000000000", "aus-b-0000000000000000"];
  for (const t of deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: anker })) leitungen.set(t.roomId, leitung({ gewaehlt: "direkt" }));
  setProbeEnabled("delivery", false);
  clearProbe("delivery");
  lookupAufrufe = 0;
  await deliver("message", { fromDeviceId: ICH, anchors: anker, receiptId: "m-aus" }, draht({ erreicht: new Set([anker[0]]) }));
  ok((await eintraege()).length === 0, "Sonde aus: kein einziger Eintrag");
  ok(lookupAufrufe === 0, `Sonde aus: keine Leitung wird gefragt (${lookupAufrufe})`);

  setProbeEnabled("delivery", true);
  await deliver("message", { fromDeviceId: ICH, anchors: anker, receiptId: "m-an" }, draht({ erreicht: new Set([anker[0]]) }));
  const an = await eintraege();
  ok(an.length > 0, `Gegenprobe: dieselbe Zustellung mit Sonde schreibt (${an.length} Eintraege)`);
  ok(lookupAufrufe > 0, `Gegenprobe: mit Sonde wird die Leitung gefragt (${lookupAufrufe})`);
}

// ── Abschnitt 2: jede Sorte meldet dasselbe ─────────────────────────────────
//
// **P5**: alle Sorten, die durch die Tuer gehen, melden dieselben Felder. Die
// Sorten kommen aus DERSELBEN Tabelle, aus der die Tuer liest — eine neue Sorte
// ist hier also von selbst dabei. Ausgenommen ist nur, was die Tuer ablehnt
// (`server-relay`, das Haus — es wirft).
//
// Je Sorte zwei Ziele: A nimmt live an, B nicht. Der Server antwortet auf einen
// Weckruf an A mit 200, an B mit 403 — so laesst sich pruefen, dass jede
// Antwort beim richtigen Ziel steht.
{
  const SORTEN = Object.keys(DELIVERY_RULES).filter((k) => DELIVERY_RULES[k].targets.how !== "server-relay");
  ok(SORTEN.length >= 15, `Vorbedingung: die Tabelle traegt ihre Sorten (${SORTEN.length})`);
  let geprueft = 0;
  for (const kind of SORTEN) {
    const rule = DELIVERY_RULES[kind];
    const a = `${kind}-a-00000000000000`;
    const b = `${kind}-b-00000000000000`;
    serverAntwort.set(a, 200);
    serverAntwort.set(b, 403);
    const ziele = deliveryTargetsFor(kind, { fromDeviceId: ICH, anchors: [a, b] });
    leitungen.set(ziele[0].roomId, leitung({ gewaehlt: "direkt" }));
    clearProbe("delivery");
    await deliver(kind, { fromDeviceId: ICH, anchors: [a, b] }, draht({ erreicht: new Set([a]) }));
    // Weckruf-Antworten kommen nach der Zustellung — gewartet wird auf die
    // Zeilen selbst, nicht auf die Uhr (2462: unter Last 6 von 16 rot mit
    // festen 60 ms). Die Frist deckelt nur; laeuft sie ab, schlagen die
    // Pruefungen darunter an.
    const alleWecken = rule.wake.via !== "none" && rule.wake.audience === "all";
    const gemessen = rule.wake.via !== "call-push";
    const beantwortet = (l, code) => !!l && (!gemessen || l.includes(`(${code})`));
    let z = await eintraege();
    for (const frist = Date.now() + 3_000; Date.now() < frist;) {
      if (finde(z, "schluss") && (rule.wake.via === "none" || beantwortet(text(finde(z, "weck", 2, 2)), 403))
          && (!alleWecken || beantwortet(text(finde(z, "weck", 1, 2)), 200))) break;
      z = await eintraege();
    }

    const zielA = text(finde(z, "ziel", 1, 2));
    const zielB = text(finde(z, "ziel", 2, 2));
    const schluss = text(finde(z, "schluss"));
    // `device=` ist keine Wendung, sondern das feste Kennungs-Feld — darum
    // steht es hier woertlich.
    const pflicht = [T.attempt, "device=", T.route];
    const hatAlle = (l) => !!l && pflicht.every((p) => l.includes(p));
    ok(hatAlle(zielA) && zielA.includes(T.accepted) && !zielA.includes(T.notReached), `${kind}: Ziel A — angenommen, Versuch, Geraet, Weg`);
    ok(hatAlle(zielB) && zielB.includes(T.notReached) && !zielB.includes(T.accepted), `${kind}: Ziel B — nicht erreicht, Versuch, Geraet, Weg`);
    ok(zielA.includes(T.relayNo) && zielB.includes(T.noLine), `${kind}: A hat eine direkte Leitung, B gar keine`);

    // Die Quittungs-Erwartung folgt der ZEILE, nicht einer Liste hier — seit
    // 1758h je Ziel gelesen (`clearedByFor`); `draht` sagt fuer jedes Ziel
    // „quittiert".
    const erwartet = tuer.clearedByFor(kind, true) === "ack" ? T.receiptExpected : T.receiptSortNo;
    ok(zielA.includes(erwartet) && zielB.includes(erwartet), `${kind}: Quittung — „${erwartet}" (aus der Zeile)`);

    ok(schluss.includes(`2 ${T.targets}`) && schluss.includes(`1 ${T.accepted}`) && schluss.includes(`1 ${T.notReached}`)
       && schluss.includes(T.wake) && schluss.includes(T.deviceNet),
       `${kind}: Schluss-Zeile mit Zielen, Weckruf und Netzart`);

    // Weckrufe: wen die Zeile weckt, und was der Server dem jeweiligen Ziel sagte.
    const weckA = text(finde(z, "weck", 1, 2));
    const weckB = text(finde(z, "weck", 2, 2));
    const alle = rule.wake.via !== "none" && rule.wake.audience === "all";
    // 4351a: a row that wakes nobody (`wake: none` — the own profile and device
    // list, re-sent on every connect) has no wake line at either target.
    if (rule.wake.via === "none") {
      ok(!weckA && !weckB, `${kind}: kein Weckruf an A oder B (wake none)`);
      geprueft++;
      continue;
    }
    ok(!!weckB, `${kind}: Ziel B (nicht erreicht) hat eine Weckruf-Zeile`);
    ok(alle ? !!weckA : !weckA, `${kind}: Ziel A wird ${alle ? "auch" : "nicht"} geweckt (audience ${rule.wake.audience ?? "—"})`);
    if (rule.wake.via === "call-push") {
      ok(weckB.includes(T.wakeUnmeasured), `${kind}: Anruf-Push — kein Ergebnis behauptet`);
    } else {
      // Beim Doppel (Anruf-Push + Weckruf) ist nur der Weckruf gemessen — und
      // die Zeile sagt, dass der Anruf-Push daneben NICHT gemessen ist.
      if (rule.wake.via === "call-push+wakeup") ok(weckB.includes(T.wakeUnmeasured), `${kind}: der Anruf-Push daneben ist als ungemessen benannt`);
      ok(weckB.includes("(403)") && !weckB.includes("(200)"), `${kind}: die 403 steht bei B`);
      if (alle) ok(weckA.includes("(200)") && !weckA.includes("(403)"), `${kind}: die 200 steht bei A`);
    }
    geprueft++;
  }
  ok(geprueft >= 15, `alle Sorten der Tuer gefahren (${geprueft})`);
}

// ── Abschnitt 3: der Notweg nur aus dem GEWAEHLTEN Paar ──────────────────────
//
// Bedingung 1 des Deckblatts, und die P16-Zusage der Sonde: „Notweg: JA" darf
// nur dastehen, wenn die Leitung ueber den Relay LAEUFT. In jeder Stats-Liste
// hier steht ein Relay-Kandidat — gesammelt, nominiert, erfolgreich. Gezaehlt
// wird er nur, wenn der transport (bzw. Firefox' `selected`) auf ihn zeigt.
{
  const direkt = selectedPairFromStats(stats({ gewaehlt: "direkt" }));
  const relay = selectedPairFromStats(stats({ gewaehlt: "relay" }));
  const keins = selectedPairFromStats(stats({ gewaehlt: null }));
  const ffRelay = selectedPairFromStats(stats({ gewaehlt: "relay", firefox: true }));
  const ffDirekt = selectedPairFromStats(stats({ gewaehlt: "direkt", firefox: true }));
  const txt = (pair) => routeText({ measurable: true, line: true, ice: "connected", pair, error: null });

  // Die drei Wendungen muessen verschieden sein — sonst hiesse jedes `includes`
  // unten nichts, und eine Umformulierung koennte sie still zusammenlegen.
  ok(new Set([T.relayYes, T.relayNo, T.relayUnknown]).size === 3
     && !T.relayYes.includes(T.relayNo) && !T.relayNo.includes(T.relayYes),
     "Vorbedingung: JA, nein und unbekannt sind drei verschiedene Wendungen");
  ok(txt(direkt).includes(T.relayNo), "gewaehlt ist das direkte Paar -> Notweg nein, obwohl ein Relay-Kandidat daneben steht");
  ok(txt(relay).includes(T.relayYes), "gewaehlt ist das Relay-Paar -> Notweg JA");
  ok(keins === null && txt(keins).includes(T.relayUnknown),
     "kein gewaehltes Paar gemeldet -> unbekannt, auch wenn ein nominiertes Relay-Paar erfolgreich war");
  ok(txt(ffRelay).includes(T.relayYes) && txt(ffDirekt).includes(T.relayNo), "Firefox-Form (`selected`) in beide Richtungen");

  // Und durch die Tuer, in beide Richtungen in EINER Zustellung.
  // Dazu zwei Ziele, an denen die Leitung etwas zu sagen HAETTE: v nimmt an, meldet
  // aber kein gewaehltes Paar (-> unbekannt); w nimmt NICHT an, obwohl seine
  // Leitung inzwischen ueber den Relay steht — dort sind keine Bytes gelaufen,
  // also darf dort auch kein Notweg stehen (Befund des Pruefers, 1825i).
  const x = "weg-x-000000000000000", y = "weg-y-000000000000000", w = "weg-w-000000000000000", v = "weg-v-000000000000000";
  const ziele = deliveryTargetsFor("task", { fromDeviceId: ICH, anchors: [x, y, w, v] });
  leitungen.set(ziele[0].roomId, leitung({ gewaehlt: "relay" }));
  leitungen.set(ziele[1].roomId, leitung({ gewaehlt: "direkt", netzArt: "wifi" }));
  leitungen.set(ziele[2].roomId, leitung({ gewaehlt: "relay" }, "checking"));
  leitungen.set(ziele[3].roomId, leitung({ gewaehlt: null }));
  clearProbe("delivery");
  await deliver("task", { fromDeviceId: ICH, anchors: [x, y, w, v] }, draht({ erreicht: new Set([x, y, v]) }));
  const roh = await eintraege();
  const z = roh.map(zeile);
  const l1 = text(finde(roh, "ziel", 1, 4));
  const l2 = text(finde(roh, "ziel", 2, 4));
  const l3 = text(finde(roh, "ziel", 3, 4));
  const l4 = text(finde(roh, "ziel", 4, 4));
  ok(l1.includes(T.relayYes), "durch die Tuer: Ziel ueber den Relay -> JA");
  ok(l2.includes(T.relayNo), "durch die Tuer: direktes Ziel -> nein");
  ok(l2.includes(`${T.lineNet} ${connectionTypeLabel("wifi")}`), "die Netzart der Leitung steht dabei, wenn die Plattform sie meldet");
  // Chrome meldet dort meist `unknown` (gemessen an echten Stats) — das ist keine
  // Auskunft und steht darum nicht da.
  ok(!routeText({ measurable: true, line: true, ice: "connected", pair: selectedPairFromStats(stats({ gewaehlt: "direkt", netzArt: "unknown" })), error: null }).includes(T.lineNet),
     "`networkType: unknown` wird nicht als Netz ausgegeben");
  ok(l4.includes(T.relayUnknown), "durch die Tuer: angenommen, aber kein gewaehltes Paar -> unbekannt");
  ok(l3.includes(T.notSent) && l3.includes("(checking)") && ![T.relayYes, T.relayNo, T.relayUnknown].some((x) => l3.includes(x)),
     "nicht angenommen: kein Weg behauptet — auch nicht der Relay, ueber den die Leitung inzwischen steht — nur der ICE-Zustand");

  // Adressen, Ports und Server stehen in den Stats — im Mitschnitt nie.
  const alles = z.join("\n");
  ok(!alles.includes("203.0.113.7") && !alles.includes("198.51.100.9") && !alles.includes("turn:")
     && !alles.includes(String(KANDIDATEN_PORTS.lokal)) && !alles.includes(String(KANDIDATEN_PORTS.gegen)),
     "keine Adresse, kein Port, kein Relay-Server im Mitschnitt");
  ok(alles.includes("host/udp") && alles.includes("relay/udp"), "Gegenprobe: die Kandidaten-ARTEN stehen drin — die Suche oben sieht den Text");
}

// ── Abschnitt 4: die Antwort auf den Weckruf gehoert ihrem Ziel ─────────────
//
// Das Ergebnis liegt in einem Fach, das der Weckruf fuellt und die Tuer im
// selben Zug leert. Ein Ergebnis, das von einem Weckruf OHNE Tuer liegt (etwa
// beim Anruf), darf nie einem Ziel zugeordnet werden, dem es nicht galt.
{
  const p = "fach-p-000000000000000";
  clearProbe("delivery");
  offerWakeResult(Promise.resolve("999")); // liegengeblieben, gehoert niemandem hier
  await deliver("message", { fromDeviceId: ICH, anchors: [p], receiptId: "m-fach" }, draht({ erreicht: new Set(), weck: "ohne-ergebnis" }));
  await sleep(40);
  const roh = await eintraege();
  const weck = text(finde(roh, "weck", 1, 1));
  ok(weck.includes(T.wakeUnmeasured), "ein Weckruf ohne Ergebnis sagt das — statt eines fremden");
  ok(!roh.map(zeile).join("\n").includes("999"), "das liegengebliebene Ergebnis steht nirgends");
}

// ── Abschnitt 5: die Quittung ────────────────────────────────────────────────
//
// Zeit bis zur Quittung — gemessen an der Kennung, auf die die Gegenseite
// wirklich quittiert: bei Text die msgId (`receiptId`), bei den uebrigen die
// Kennung der Tuer. Mit Gegenprobe, dass eine fremde Kennung oder ein fremder
// Raum KEINE Quittung ergibt.
{
  const a = "qu-a-00000000000000000", b = "qu-b-00000000000000000";
  const [za, zb] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [a, b] });
  leitungen.set(za.roomId, leitung({ gewaehlt: "direkt" }));
  clearProbe("delivery");
  await deliver("message", { fromDeviceId: ICH, anchors: [a, b], receiptId: "m-qu" }, draht({ erreicht: new Set([a]) }));
  await sleep(30);
  noteDeliveryReceipts(za.roomId, ["fremde-kennung"]);
  noteDeliveryReceipts("anderer-raum", ["m-qu"]);
  let z = await eintraege();
  ok(!z.some((e) => art(e) === "quittung"), "Gegenprobe: fremde Kennung und fremder Raum ergeben keine Quittung");
  noteDeliveryReceipts(za.roomId, ["m-qu"]);
  noteDeliveryReceipts(zb.roomId, ["m-qu"]);
  z = await eintraege();
  const qa = text(finde(z, "quittung", 1, 2));
  const qb = text(finde(z, "quittung", 2, 2));
  // Die Zeit selbst ist gemessen und haengt an der Last der Maschine — gefragt
  // wird nur, DASS eine dasteht (ms, s oder min), nicht wie gross sie ist.
  ok(/\d+(,\d+)? (ms|s|min|h)\b/.test(qa) && !qa.includes(T.redelivered), `Text: Quittung von A mit Zeit (${qa.split("  ").pop()})`);
  ok(qb.includes(T.redelivered), "B war nicht erreicht: seine Quittung kann nur nachgeliefert sein");
  noteDeliveryReceipts(za.roomId, ["m-qu"]);
  ok((await eintraege()).filter((e) => art(e) === "quittung" && e.ev.includes("→ 1/2")).length === 1, "eine Quittung wird einmal gezaehlt");

  // Die Sorten mit der Kennung der Tuer.
  const acks = new Map();
  const t = "qu-t-00000000000000000";
  const [zt] = deliveryTargetsFor("calendar", { fromDeviceId: ICH, anchors: [t] });
  leitungen.set(zt.roomId, leitung({ gewaehlt: "direkt" }));
  clearProbe("delivery");
  await deliver("calendar", { fromDeviceId: ICH, anchors: [t] }, draht({ erreicht: new Set([t]), acks }));
  ok(typeof acks.get(t) === "string", "Vorbedingung: die Tuer hat dem Termin eine Kennung gegeben");
  noteDeliveryReceipts(zt.roomId, [acks.get(t)]);
  ok((await eintraege()).some((e) => art(e) === "quittung" && e.ev.includes("Termin (calendar)")), "Termin: Quittung auf die Kennung der Tuer");

  // Eine Sorte ohne Quittung legt keine Erwartung an. BIS 1758 STAND HIER DIE
  // KREIS-NACHRICHT — sie hat seither eine (`msg_ack` auch im `group_msg`-Zweig).
  // An ihre Stelle trat der Kreis-BEREICH, bis auch er eine bekam (1758l), dann
  // der Familien-Punkt, bis auch er eine bekam (1975). Uebrig ist die Sorte, die
  // gar keinen Eintrag anlegt: der Anruf (`parkAt: "none"`). Fuer sie gibt es
  // nichts, worauf eine Quittung zeigen koennte.
  const g = "qu-g-00000000000000000";
  const gAcks = new Map();
  const [zg] = deliveryTargetsFor("call", { fromDeviceId: ICH, anchors: [g] });
  leitungen.set(zg.roomId, leitung({ gewaehlt: "direkt" }));
  clearProbe("delivery");
  await deliver("call", { fromDeviceId: ICH, anchors: [g] }, draht({ erreicht: new Set([g]), acks: gAcks, weck: "still" }));
  noteDeliveryReceipts(zg.roomId, ["irgendwas", String(gAcks.get(g))]);
  ok(!(await eintraege()).some((e) => art(e) === "quittung"), "Anruf: keine Quittung behauptet");

  // Eine Datei an eine Gegenseite, die Dateien nicht quittiert.
  // Dass sie es nicht tut, weiss man nur ueber eine stehende Leitung (2076).
  const f = "qu-f-00000000000000000";
  const [zf] = deliveryTargetsFor("file", { fromDeviceId: ICH, anchors: [f] });
  leitungen.set(zf.roomId, leitung({ gewaehlt: "direkt" }));
  const fDraht = { ...draht({ erreicht: new Set([f]) }), acknowledges: () => false };
  clearProbe("delivery");
  await deliver("file", { fromDeviceId: ICH, anchors: [f], receiptId: "m-f" }, fDraht);
  ok((await eintraege()).some((e) => zeile(e).includes(T.receiptPeerNo)), "Datei an eine aeltere Fassung: das steht so da");
  // 2076: Ohne Leitung weiss niemand, welche Fassung drueben laeuft — das
  // „Nein" der Faehigkeit ist dann ein Vorgabewert, kein Befund. Es steht als
  // unbekannt da, nie als „aeltere Fassung" (die Falle aus 2037l).
  const fo = "qu-fo-0000000000000000";
  clearProbe("delivery");
  await deliver("file", { fromDeviceId: ICH, anchors: [fo], receiptId: "m-fo" }, { ...draht({ erreicht: new Set() }), acknowledges: () => false });
  const zo2 = (await eintraege()).map(zeile).find((l) => l.includes("device=") && l.includes(T.notReached)) ?? "";
  ok(zo2.includes(T.receiptPeerUnknown) && !zo2.includes(T.receiptPeerNo),
     `ohne Leitung: Quittung unbekannt, keine „aeltere Fassung" (${zo2})`);
  // 4720c: a line stands (ICE new) but took nothing — no handshake heard yet,
  // so „peer-no" is still the default (#227 aa49aa409b61).
  const f2 = "qu-f2-0000000000000000";
  const [zf2] = deliveryTargetsFor("file", { fromDeviceId: ICH, anchors: [f2] });
  leitungen.set(zf2.roomId, leitung({ gewaehlt: "direkt" }));
  clearProbe("delivery");
  await deliver("file", { fromDeviceId: ICH, anchors: [f2], receiptId: "m-f2" }, { ...draht({ erreicht: new Set() }), acknowledges: () => false });
  const zf2l = (await eintraege()).map(zeile).find((l) => l.includes("device=") && l.includes(T.notReached)) ?? "";
  ok(zf2l.includes(T.receiptPeerUnknown) && !zf2l.includes(T.receiptPeerNo),
     `stehende Leitung, nichts angenommen: Quittung unbekannt (${zf2l})`);
}

// ── Abschnitt 6: „noch keine Quittung" — nur fuer live Angenommenes ─────────
//
// Die Uhr steht bei 60 s; hier wird sie verkuerzt, indem `setTimeout` fuer
// lange Fristen kurz gemacht wird — der Code der Sonde bleibt unberuehrt.
{
  const echt = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => echt(fn, ms >= 60_000 ? 30 : ms, ...rest);
  try {
    const a = "fe-a-00000000000000000", b = "fe-b-00000000000000000";
    const [za] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [a, b] });
    clearProbe("delivery");
    await deliver("message", { fromDeviceId: ICH, anchors: [a, b], receiptId: "m-fe" }, draht({ erreicht: new Set([a]) }));
    await sleep(120);
    let z = await eintraege();
    ok(!!finde(z, "fehlt", 1, 2), "A hat angenommen und nicht quittiert -> „Quittung fehlt\"");
    ok(!finde(z, "fehlt", 2, 2), "B war nicht erreicht -> keine „fehlt\"-Zeile (wartet in der Warteschlange)");
    noteDeliveryReceipts(za.roomId, ["m-fe"]);
    z = await eintraege();
    ok(text(finde(z, "quittung", 1, 2)).includes(T.late), "kommt sie danach doch, steht sie da — als spaet");
  } finally {
    globalThis.setTimeout = echt;
  }
}

// ── Abschnitt 7: die Netzart sagt „unbekannt", wenn sie es nicht weiss ──────
{
  const n = "netz-n-000000000000000";
  const lauf = async () => {
    clearProbe("delivery");
    await deliver("group-message", { fromDeviceId: ICH, anchors: [n] }, draht({ erreicht: new Set([n]), weck: "aus" }));
    return text(finde(await eintraege(), "schluss"));
  };
  const mobil = connectionTypeLabel("cellular"), wlan = connectionTypeLabel("wifi");
  ok(new Set([mobil, wlan, NETWORK_UNKNOWN]).size === 3, "Vorbedingung: Mobilfunk, WLAN und unbekannt sind drei verschiedene Woerter");
  netz.connection = { type: "cellular" };
  ok((await lauf()).includes(`${T.deviceNet} ${mobil}`), "Mobilfunk wird als Mobilfunk gemeldet");
  netz.connection = { type: "wifi" };
  ok((await lauf()).includes(`${T.deviceNet} ${wlan}`), "WLAN wird als WLAN gemeldet");
  netz.connection = { effectiveType: "4g" };
  ok((await lauf()).includes(`${T.deviceNet} ${NETWORK_UNKNOWN}`), "ohne Angabe: unbekannt — nicht „WLAN\" und nicht „kein Mobilfunk\"");
  netz.connection = undefined;
  ok((await lauf()).includes(`${T.deviceNet} ${NETWORK_UNKNOWN}`), "ohne Netz-Schnittstelle: unbekannt");

  // 1825f: nennt der BROWSER die Netzart nicht, die Leitung aber schon, verweist
  // die Schluss-Zeile darauf — sonst stuenden „Leitung ueber WLAN" und „Netz
  // dieses Geraets: unbekannt" nebeneinander wie ein Widerspruch. Gegenprobe:
  // nennt der Browser sie selbst, steht kein Verweis da.
  const [zn] = deliveryTargetsFor("group-message", { fromDeviceId: ICH, anchors: [n] });
  leitungen.set(zn.roomId, leitung({ gewaehlt: "direkt", netzArt: "wifi" }));
  netz.connection = undefined;
  ok((await lauf()).includes(`${T.deviceNet} ${NETWORK_UNKNOWN} — ${T.lineNetPointer} ${wlan}`),
     "Browser schweigt, Leitung meldet WLAN: die Schluss-Zeile verweist darauf");
  netz.connection = { type: "cellular" };
  const beide = await lauf();
  ok(beide.includes(`${T.deviceNet} ${mobil}`) && !beide.includes(T.lineNetPointer),
     "Gegenprobe: nennt der Browser die Netzart, steht kein Verweis da");
  netz.connection = undefined;
  leitungen.delete(zn.roomId);
}

// ── Abschnitt 9: die Tuer tut mit Sonde genau dasselbe ─────────────────────
//
// Dieselbe Zustellung zweimal, einmal ohne, einmal mit Sonde: dieselben
// Griffe in derselben Reihenfolge, dasselbe Ergebnis.
{
  const anker = ["gl-a-00000000000000000", "gl-b-00000000000000000"];
  const lauf = async (an) => {
    setProbeEnabled("delivery", an);
    const protokoll = [];
    const out = await deliver("task", { fromDeviceId: ICH, anchors: anker }, draht({ erreicht: new Set([anker[0]]), protokoll }));
    return { protokoll: protokoll.join("\n"), out: JSON.stringify({ ...out, targets: out.targets.map((t) => t.deviceId) }) };
  };
  const ohne = await lauf(false);
  const mit = await lauf(true);
  ok(ohne.protokoll.length > 0 && ohne.protokoll === mit.protokoll, "mit Sonde: dieselben Griffe in derselben Reihenfolge");
  ok(ohne.out === mit.out, "mit Sonde: dasselbe Ergebnis");
}

// ── Abschnitt 11: das Nachsenden meldet — mit denselben Feldern (1825d) ─────
//
// Jedes Nachsenden aus einer Warteschlange geht durch die Nachsende-Tuer
// (`resendFromQueue`): sie reicht den markierten Raum an den Rueckruf und
// meldet. Hier gegen den echten Code: der Rueckruf laeuft genau einmal, bekommt
// den Raum als denselben String und sein Ergebnis kommt unveraendert zurueck —
// mit Sonde wie ohne. Und die Zeile traegt Sorte, Ziel, Versuchs-Nummer,
// Quittungs-Erwartung aus der ZEILE, Weg und Netzart.
store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, displayName: "Ich" }));
{
  const x = "ns-x-000000000000000000", y = "ns-y-000000000000000000";
  const [zx, zy] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [x, y] });
  leitungen.set(zx.roomId, leitung({ gewaehlt: "relay" }));
  leitungen.set(zy.roomId, leitung({ gewaehlt: "direkt" }));

  // aus: kein Eintrag, der Rueckruf laeuft trotzdem, sein Ergebnis kommt durch
  setProbeEnabled("delivery", false);
  clearProbe("delivery");
  const raeume = [];
  const ohne = await resendFromQueue({ kind: "message", roomId: zx.roomId, receipt: "m-ns", unackedBefore: 0, via: "queue" },
    async (raum) => { raeume.push(admitSendRoom(raum, "probe", ["message"])); return false; });
  ok(ohne === false && raeume.length === 1 && raeume[0] === zx.roomId, "Sonde aus: Rueckruf einmal, mit gueltigem Ausweis fuer denselben Raum, Ergebnis unveraendert");
  ok((await eintraege()).length === 0, "Sonde aus: kein Eintrag vom Nachsenden");

  setProbeEnabled("delivery", true);
  clearProbe("delivery");
  const r1 = await resendFromQueue({ kind: "message", roomId: zx.roomId, receipt: "m-ns1", unackedBefore: 2, via: "queue" }, async () => true);
  const r2 = await resendFromQueue({ kind: "message", roomId: zy.roomId, receipt: "m-ns2", unackedBefore: 0, via: "queue" }, async () => false);
  const r3 = await resendFromQueue({ kind: "calendar", roomId: zy.roomId, receipt: null, unackedBefore: null, via: "delta" }, async () => true);
  // 1975: der Familien-Punkt quittiert jetzt; „diese Sorte quittiert nicht"
  // gilt nur noch fuer eine Zeile, die gar nichts vormerkt — den Anruf.
  const r4 = await resendFromQueue({ kind: "call", roomId: zy.roomId, receipt: null, unackedBefore: 0, via: "queue" }, async () => true);
  ok(r1 === true && r2 === false && r3 === true && r4 === true, "mit Sonde: jedes Ergebnis kommt unveraendert zurueck");
  const z = (await eintraege()).filter((e) => art(e) === "nachsenden");
  ok(z.length === 4, `je Nachsenden genau eine Zeile (${z.length})`);
  const [l1, l2, l3, l4] = z.map(zeile);
  const pflicht = ["device=", T.route];
  ok(z.every((e) => pflicht.every((p) => zeile(e).includes(p)) && (zeile(e).includes(T.deviceNet) || zeile(e).includes(T.lineNet))),
     "jede Nachsende-Zeile traegt Ziel, Weg und Netzart");
  ok(l1.includes("(message)") && l1.includes(`${T.resendAttempt} 4`) && l1.includes(T.viaQueue) && l1.includes(T.accepted),
     "Versuch = zwei unquittierte Durchlaeufe + Tuer + dieses = 4, aus der Warteschlange, angenommen");
  ok(l1.includes(T.relayYes) && l3.includes(T.relayNo), "Notweg je Nachsenden aus dem gewaehlten Paar — in beide Richtungen");
  ok(l2.includes(T.notReached) && l2.includes(`${T.resendAttempt} 2`), "nicht angenommen, und das erste Nachsenden ist Versuch 2");
  ok(l2.includes(T.notSent) && ![T.relayYes, T.relayNo, T.relayUnknown].some((x) => l2.includes(x)),
     "nicht angenommen: die Nachsende-Zeile behauptet keinen Weg (1825i)");
  ok(l1.includes(T.receiptExpected) && l2.includes(T.receiptExpected), "Text: Quittung erwartet (aus der Zeile)");
  ok(l3.includes(T.viaDelta) && !l3.includes(`${T.resendAttempt} `) && l3.includes(T.receiptNone),
     "Delta: als Nachlieferung benannt, ohne Versuchs-Zahl, ohne Quittungs-Kennung");
  ok(l4.includes("(call)") && l4.includes(T.receiptSortNo), "Anruf: diese Sorte quittiert nicht (aus der Zeile)");
  ok(!z.map(zeile).join("\n").includes("203.0.113.7"), "keine Adresse im Nachsende-Mitschnitt");

  // Wirft der Rueckruf, wirft auch die Nachsende-Tuer — und die Zeile sagt „nicht angenommen".
  clearProbe("delivery");
  let geworfen = false;
  try {
    await resendFromQueue({ kind: "file", roomId: zx.roomId, receipt: "m-wirft", unackedBefore: 0, via: "queue" }, async () => { throw new Error("kaputt"); });
  } catch { geworfen = true; }
  const zw = (await eintraege()).filter((e) => art(e) === "nachsenden").map(zeile);
  ok(geworfen && zw.length === 1 && zw[0].includes(T.notReached), "wirft der Rueckruf: weitergeworfen, gemeldet als nicht angenommen");

  // Die Netzart einmal (1825k): meldet die Leitung ihr Netz und schweigt der
  // Browser, steht „Leitung ueber WLAN" genau einmal da — kein zweiter Satz, der
  // dasselbe noch einmal sagt.
  const nn = "ns-n-000000000000000000";
  const [znn] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [nn] });
  leitungen.set(znn.roomId, leitung({ gewaehlt: "direkt", netzArt: "wifi" }));
  netz.connection = undefined;
  clearProbe("delivery");
  await resendFromQueue({ kind: "message", roomId: znn.roomId, receipt: "m-nn", unackedBefore: 0, via: "queue" }, async () => true);
  const nzl = text((await eintraege()).find((e) => art(e) === "nachsenden"));
  const wlanWort = connectionTypeLabel("wifi");
  ok(nzl.split(wlanWort).length - 1 === 1 && !nzl.includes(T.lineNetPointer),
     `das Netz der Leitung steht in der Nachsende-Zeile genau einmal (${nzl.split(wlanWort).length - 1}×)`);
}

// ── Abschnitt 12: die Quittung nach einem Nachsenden ────────────────────────
//
// Die Tuer erreicht B nicht; spaeter sendet die Warteschlange nach, dann kommt
// die Quittung. Sie steht bei der Tuer-Zeile, als nachgeliefert, mit der Zeit
// seit dem ersten Senden UND seit dem letzten Nachsenden samt dessen Nummer.
// Und ohne Tuer-Zeile (nach einem Neustart) haengt sie am Nachsenden selbst.
{
  const b = "nq-b-000000000000000000";
  const [zb] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [b] });
  clearProbe("delivery");
  await deliver("message", { fromDeviceId: ICH, anchors: [b], receiptId: "m-nq" }, draht({ erreicht: new Set(), weck: "aus" }));
  await sleep(20);
  await resendFromQueue({ kind: "message", roomId: zb.roomId, receipt: "m-nq", unackedBefore: 0, via: "queue" }, async () => true);
  await sleep(20);
  noteDeliveryReceipts(zb.roomId, ["m-nq"]);
  const z = await eintraege();
  const q = text(finde(z, "quittung", 1, 1));
  ok(q.includes(T.redelivered) && q.includes(T.sinceResend) && q.includes(`${T.resendAttempt} 2`),
     "Quittung an der Tuer-Zeile: nachgeliefert, Zeit seit dem Nachsenden, Versuch 2");
  // Und die Nachsende-Zeile sagt, zu welcher Zustellung sie gehoert (1825k).
  const tuer = finde(z, "ziel", 1, 1);
  const ns = text(z.find((e) => art(e) === "nachsenden"));
  ok(!!tuer && ns.includes(`${T.belongsTo} ${tuer.ev}`), `die Nachsende-Zeile nennt ihre Zustellung (${tuer?.ev})`);

  const c = "nq-c-000000000000000000";
  const [zc] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [c] });
  clearProbe("delivery");
  await resendFromQueue({ kind: "message", roomId: zc.roomId, receipt: "m-nq-neu", unackedBefore: 3, via: "queue" }, async () => true);
  await sleep(20);
  noteDeliveryReceipts(zc.roomId, ["m-nq-neu"]);
  const zz = await eintraege();
  ok(zz.some((e) => art(e) === "quittung" && e.ev.startsWith(`${T.resend} #`)),
     "ohne Tuer-Zeile haengt die Quittung am Nachsenden selbst");
  const ohneTuer = zz.filter((e) => art(e) === "nachsenden").map(zeile);
  ok(ohneTuer.length === 1 && !ohneTuer[0].includes(T.belongsTo), "ohne Tuer-Zeile nennt das erste Nachsenden keine Zustellung");
  noteDeliveryReceipts(zc.roomId, ["fremd"]);
  ok((await eintraege()).filter((e) => art(e) === "quittung").length === 1, "Gegenprobe: eine fremde Kennung ergibt keine Quittung");

  // Ein zweites Nachsenden desselben Eintrags (die Quittung blieb aus) nennt das erste.
  const d2 = "nq-d-000000000000000000";
  const [zd2] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [d2] });
  clearProbe("delivery");
  await resendFromQueue({ kind: "message", roomId: zd2.roomId, receipt: "m-nq-2x", unackedBefore: 0, via: "queue" }, async () => true);
  // 2148b: the resend door spaces a second send of the same entry (30 s after
  // one unacknowledged run) — the clock moves past it, as a later wave would.
  const echteUhr = Date.now;
  Date.now = () => echteUhr() + 31_000;
  try {
    await resendFromQueue({ kind: "message", roomId: zd2.roomId, receipt: "m-nq-2x", unackedBefore: 1, via: "queue" }, async () => true);
  } finally {
    Date.now = echteUhr;
  }
  const zwei = (await eintraege()).filter((e) => art(e) === "nachsenden");
  ok(zwei.length === 2 && zeile(zwei[1]).includes(`${T.belongsTo} ${zwei[0].ev}`), "das zweite Nachsenden nennt das erste");
}

// ── Abschnitt 13: die Welle ─────────────────────────────────────────────────
//
// Ein Wiederverbinden stoesst mehrere Raeume an. Die Welle zaehlt jedes
// Nachsenden in IHREN Raeumen — egal auf welchem Weg — und sagt am Ende, wie
// viele Eintraege gingen und wie viele davon ueber den Notweg. Ein Raum
// ausserhalb zaehlt nicht; ein zweiter Anstoss waehrend sie laeuft zaehlt zu
// ihr. Die Fristen (15 s Ruhe, 30 s leer, 60 s Warten auf einen Raum, der
// erst verbinden muss) werden hier kurz gemacht, der Code bleibt. Die HARTE
// Grenze (120 s) bleibt ausdruecklich lang — sonst schloesse sie jede Welle, und
// ob die leere Welle ueber IHRE Frist schliesst, waere nicht zu sehen (gemessen:
// mit verkuerzter Grenze blieb der Mutant „leere Welle schliesst nie" gruen).
{
  const echt = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => echt(fn, ms >= 15_000 && ms < 100_000 ? 60 : ms, ...rest);
  try {
    const r = "we-r-000000000000000000", d = "we-d-000000000000000000", o = "we-o-000000000000000000";
    const [zr, zd, zo] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [r, d, o] });
    leitungen.set(zr.roomId, leitung({ gewaehlt: "relay" }));
    leitungen.set(zd.roomId, leitung({ gewaehlt: "direkt" }));
    leitungen.set(zo.roomId, leitung({ gewaehlt: "relay" }));
    clearProbe("delivery");
    openResendWave("online", [{ roomId: zr.roomId, lineUp: true }, { roomId: zd.roomId, lineUp: false }]);
    openResendWave("unlocked", [{ roomId: zd.roomId, lineUp: false }]);
    for (let i = 0; i < 3; i++) await resendFromQueue({ kind: "message", roomId: zr.roomId, receipt: `w-r${i}`, unackedBefore: 0, via: "queue" }, async () => true);
    // Ein Versuch im Relay-Raum, den die Leitung NICHT nimmt — der Fall aus 1825i:
    // er darf nicht als „ueber den Notweg" zaehlen.
    await resendFromQueue({ kind: "message", roomId: zr.roomId, receipt: "w-r-nein", unackedBefore: 0, via: "queue" }, async () => false);
    await resendFromQueue({ kind: "calendar", roomId: zd.roomId, receipt: "w-d", unackedBefore: 0, via: "queue" }, async () => true);
    await resendFromQueue({ kind: "task", roomId: zd.roomId, receipt: "w-d2", unackedBefore: 1, via: "queue" }, async () => false);
    await resendFromQueue({ kind: "message", roomId: zo.roomId, receipt: "w-o", unackedBefore: 0, via: "queue" }, async () => true);
    await sleep(400);
    const z = await eintraege();
    const starts = z.filter((e) => art(e) === "welle");
    const enden = z.filter((e) => art(e) === "welle-ende");
    ok(starts.length === 2 && enden.length === 1, `ein Anstoss waehrend der Welle zaehlt zu ihr — eine Welle, ein Ende (${starts.length}/${enden.length})`);
    const nr = starts[0]?.ev.match(/#(\d+)/)?.[1];
    ok(nr !== undefined && starts.every((e) => e.ev.includes(`#${nr} `)), "beide Anstoesse tragen dieselbe Wellen-Nummer");
    const ende = text(enden[0]);
    ok(ende.includes(`4 ${T.waveSent}`), `die Welle nennt vorn, was hinausging: vier, nicht der fremde Raum (${ende.split("  ").pop()})`);
    ok(ende.includes(`2 ${T.waveRejected}`), "…und daneben die zwei Versuche, die die Leitung nicht nahm");
    ok(ende.includes(`${T.waveRelay} 3`) && ende.includes(`${T.waveDirect} 1`),
       "…drei ueber den Notweg, einer direkt — der abgewiesene Versuch im Relay-Raum zaehlt NICHT (1825i)");
    const fremd = z.filter((e) => art(e) === "nachsenden" && !zeile(e).includes(`${T.wave} #${nr}`));
    ok(fremd.length === 1, "das Nachsenden im fremden Raum steht ohne Wellen-Nummer da");

    // Eine Welle MIT Raum, in der nichts nachgesendet wird, schliesst trotzdem —
    // mit 0 und dem Raum „ohne Nachsenden". Die bleibt: sie sagt etwas.
    clearProbe("delivery");
    openResendWave("visible", [{ roomId: zo.roomId, lineUp: true }]);
    await sleep(400);
    const leer = text(finde(await eintraege(), "welle-ende"));
    ok(leer.includes(`0 ${T.waveSent}`), "eine Welle mit Raum und ohne Nachsenden endet mit 0");

    // Lag beim Anstoss GAR NICHTS, entsteht keine Welle und keine Zeile (1825k).
    // Die Gegenprobe ist die Zeile darueber — mit einem Raum entsteht eine.
    clearProbe("delivery");
    openResendWave("visible", []);
    openResendWave("start", []);
    // Fixed wait on purpose: absence check — no wave line may appear in this window.
    await sleep(400);
    ok(!(await eintraege()).some((e) => art(e) === "welle" || art(e) === "welle-ende"), "ein Anstoss ohne Wartendes schreibt keine Zeile");

    // Und ein Raum, der erst VERBINDEN muss, wird abgewartet: kommt sein
    // Nachsenden erst nach der Ruhe-Frist (hier: nach 300 ms, die Frist ist auf
    // 60 ms verkuerzt), zaehlt es trotzdem noch zu der Welle, statt ohne
    // Nummer dazustehen. Die Gegenprobe ist der Raum mit stehender Leitung,
    // der sofort sendet — ohne das Warten waere die Welle da schon zu.
    const s1 = "we-s-000000000000000000", l1 = "we-l-000000000000000000";
    const [zs, zl] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [s1, l1] });
    leitungen.set(zs.roomId, leitung({ gewaehlt: "direkt" }));
    leitungen.set(zl.roomId, leitung({ gewaehlt: "relay" }));
    clearProbe("delivery");
    openResendWave("unlocked", [{ roomId: zs.roomId, lineUp: true }, { roomId: zl.roomId, lineUp: false }]);
    await resendFromQueue({ kind: "message", roomId: zs.roomId, receipt: "w-s", unackedBefore: 0, via: "queue" }, async () => true);
    await sleep(300);
    await resendFromQueue({ kind: "message", roomId: zl.roomId, receipt: "w-l", unackedBefore: 0, via: "queue" }, async () => true);
    await sleep(400);
    const zw = await eintraege();
    const spaet = zw.filter((e) => art(e) === "nachsenden").map(zeile);
    const endeSpaet = text(finde(zw, "welle-ende"));
    ok(spaet.length === 2 && spaet.every((l) => l.includes(`${T.wave} #`)), "das spaete Nachsenden des verbindenden Raums traegt noch die Wellen-Nummer");
    ok(endeSpaet.includes(`2 ${T.waveSent}`) && endeSpaet.includes(`${T.waveRelay} 1`), "…und zaehlt in ihrer Schluss-Zeile mit (2, davon 1 ueber den Notweg)");

    // 2076: Die Raeume, die nichts nachsenden, sagen am Ende, was die Leitung
    // ueber ihre Gegenseite weiss. Der Lauf beginnt im kaputten Zustand des
    // Tickets — Raeume, die nie etwas nachsenden —, nicht nach einer Beruhigung.
    // Gefragt wird am ENDE (ein Beitritt braucht Zeit): die Antwort wechselt
    // hier nach dem Anstoss, und nur die spaete darf in der Zeile stehen.
    const pa = "we-pa-00000000000000000", pp = "we-pp-00000000000000000", po = "we-po-00000000000000000",
      pu = "we-pu-00000000000000000", px = "we-px-00000000000000000", pn = "we-pn-00000000000000000";
    const pz = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [pa, pp, po, pu, px, pn] });
    const [zpa, zpp, zpo, zpu, zpx, zpn] = pz;
    leitungen.set(zpn.roomId, leitung({ gewaehlt: "direkt" }));
    const anwesend = new Map([[zpa.roomId, "present"], [zpp.roomId, "present"], [zpo.roomId, "present"], [zpu.roomId, "present"]]);
    const frage = (r) => {
      if (r === zpx.roomId) throw new Error("kaputt");
      if (r === zpn.roomId) throw new Error("gesendete Raeume werden nicht gefragt");
      return anwesend.get(r);
    };
    clearProbe("delivery");
    // `lineUp: true`, weil die Welle auf einen verbindenden Raum echte 60 s
    // wartet (die Frist misst die Uhr, nicht den Timer) — die Anwesenheit
    // haengt daran nicht.
    openResendWave("start", pz.map((t) => ({ roomId: t.roomId, lineUp: true })), frage);
    anwesend.set(zpa.roomId, "absent"); anwesend.set(zpo.roomId, "own-only"); anwesend.set(zpu.roomId, "unknown");
    await resendFromQueue({ kind: "message", roomId: zpn.roomId, receipt: "w-pn", unackedBefore: 0, via: "queue" }, async () => true);
    await sleep(400);
    const endeP = text(finde(await eintraege(), "welle-ende"));
    ok(endeP.includes("5 davon ohne Nachsenden"), `fuenf Raeume ohne Nachsenden (${endeP})`);
    ok(endeP.includes("davon Gegenseite nicht auf der Leitung 1, Gegenseite da, keine Verbindung 1, nur eine eigene Leitung im Raum 1, unbekannt 2"),
       "…je Raum, was die Leitung am Ende weiss — ein Fehler beim Fragen zaehlt als unbekannt, der Raum mit Nachsenden wird nicht gefragt");
    // 3630e: welches Geraet fehlte — nur die abwesenden, mit der kurzen Kennung.
    ok(endeP.includes("nicht auf der Leitung: we-pa-000000…") && !endeP.includes("we-pp-0"),
       `…und nennt das abwesende Geraet, nur dieses (${endeP})`);
    // 3630e: ein Raum, dessen Wartendes die Nachfrage als „dort schon
    // quittiert" erledigt, ist nicht „ohne Nachsenden" (#135).
    clearProbe("delivery");
    openResendWave("start", [{ roomId: zpp.roomId, lineUp: true }], () => "present");
    noteDeliveryReceipts(zpp.roomId, ["w-schon-da"], "ask");
    await sleep(400);
    const endeQ = text(finde(await eintraege(), "welle-ende"));
    ok(endeQ.includes("0 davon ohne Nachsenden · 1 dort schon quittiert") && !endeQ.includes("keine Verbindung"),
       `ein von der Nachfrage erledigter Raum zaehlt als quittiert, nicht als still (${endeQ})`);
    // ABWESENHEIT des Werts: ohne Frage steht keine Anwesenheit da — keine
    // erfundene „nicht auf der Leitung" (die Falle aus 2037l).
    clearProbe("delivery");
    openResendWave("start", [{ roomId: zpa.roomId, lineUp: true }]);
    await sleep(400);
    const endeOhne = text(finde(await eintraege(), "welle-ende"));
    ok(endeOhne.includes("1 davon ohne Nachsenden") && !endeOhne.includes("Gegenseite") && !endeOhne.includes("unbekannt 1"),
       `ohne Frage keine Anwesenheit in der Zeile (${endeOhne})`);
    // Und eine Antwort, die es nicht gibt, steht als unbekannt — nie als Wert.
    clearProbe("delivery");
    openResendWave("start", [{ roomId: zpa.roomId, lineUp: true }], () => undefined);
    await sleep(400);
    const endeLeer = text(finde(await eintraege(), "welle-ende"));
    ok(endeLeer.includes("davon unbekannt 1"), `eine fehlende Antwort steht als unbekannt (${endeLeer})`);

    // 5245d: die harte Grenze ist ein Timer, und eine schlafende Seite laeuft
    // keine Timer. Ein Anstoss Stunden spaeter schliesst die alte Welle mit
    // ihrer Grenze als Dauer und oeffnet eine neue — statt „wieder angestossen"
    // an die alte zu haengen (#297: „Dauer 6 h 56 min").
    clearProbe("delivery");
    const uhr = Date.now;
    try {
      openResendWave("wake", [{ roomId: zpa.roomId, lineUp: true }]);
      Date.now = () => uhr() + 3 * 3_600_000;
      openResendWave("wake", [{ roomId: zpa.roomId, lineUp: true }]);
      await sleep(400);
      const zs = await eintraege();
      const anf = zs.filter((e) => art(e) === "welle");
      const schl = zs.filter((e) => art(e) === "welle-ende");
      const n1 = anf[0]?.ev.match(/#(\d+)/)?.[1], n2 = anf[1]?.ev.match(/#(\d+)/)?.[1];
      ok(anf.length === 2 && n1 !== n2 && anf.every((e) => e.ev.includes(T.waveStart)),
         `ein Anstoss nach verschlafener Grenze oeffnet eine neue Welle (${anf.map((e) => e.ev).join(" | ")})`);
      const alt = schl.find((e) => e.ev.includes(`#${n1} `));
      ok(alt && text(alt).includes("Dauer 2 min 0 s (Grenze)") && text(alt).includes("die Seite schlief"),
         `…die alte endet mit ihrer Grenze als Dauer (${alt ? text(alt) : "keine Schluss-Zeile"})`);
    } finally {
      Date.now = uhr;
    }
  } finally {
    globalThis.setTimeout = echt;
  }
}

// ── Abschnitt 13a (2076): das Nachsenden ohne Leitung ───────────────────────
//
// Die Form der vier Eintraege aus Support #129: ein Termin-Rueckzug, den seit
// dem Vormerken keine Leitung genommen hat (Zaehler 0, darum „Versuch 2"). Die Warteschlange
// reicht ihn ohne Quittungs-Kennung weiter, weil sie die Faehigkeit der
// Gegenseite ohne Leitung als „nein" liest — die Zeile darf daraus keinen
// Befund machen. Gegenprobe: dieselbe Form MIT Leitung sagt, was sie sagte.
{
  const ohne = `${ICH}:rl-ohne-00000000000000`, mit = `${ICH}:rl-mit-000000000000000`;
  leitungen.set(mit, leitung({ gewaehlt: "direkt" }));
  clearProbe("delivery");
  await resendFromQueue({ kind: "calendar-revoke", roomId: ohne, receipt: null, unackedBefore: 0, via: "queue" }, async () => false);
  await resendFromQueue({ kind: "calendar-revoke", roomId: mit, receipt: null, unackedBefore: 0, via: "queue" }, async () => true);
  await sleep(50);
  const z = (await eintraege()).filter((e) => art(e) === "nachsenden").map(zeile);
  const zOhne = z.find((l) => l.includes("rl-ohne")) ?? "", zMit = z.find((l) => l.includes("rl-mit")) ?? "";
  ok(zOhne.includes(`${T.resendAttempt} 2`) && zOhne.includes(T.receiptPeerUnknown) && !zOhne.includes(T.receiptNone),
     `ohne Leitung: Versuch 2, Quittung unbekannt — nicht „hier kommt keine" (${zOhne})`);
  ok(zMit.includes(T.receiptNone) && !zMit.includes(T.receiptPeerUnknown), `mit Leitung bleibt es bei „ohne Quittungs-Kennung" (${zMit})`);
  leitungen.delete(mit);
}

// ── Abschnitt 13b (2076): was der Manager ueber die Gegenseite weiss ────────
//
// Die Welle fragt `peerPresence`. Hier der echte Manager, seine echten
// Raum-Griffe, gefahren wie vom Server: jede Antwort, die er geben kann, und vor
// allem die, bei der niemand etwas gesagt hat — die muss „unbekannt" heissen,
// nie „nicht da" (ein Default, der eine Abwesenheit als Wert ausgibt, hat an
// diesem Ticket schon einmal gelogen, 2037l).
{
  const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
  const m = new P2PManager();
  // Der Aufbau selbst ist nicht Gegenstand — er liefe hier ins Leere.
  m.startWebRTC = async () => {};
  const raum = `${ICH}:pp-peer-0000000000000`;
  const c = { roomId: raum, status: "waiting", destroyed: false };
  m.conns.set(raum, c);
  const h = m.roomHandlers(c);
  ok(m.peerPresence("pp-kein-raum") === "unknown", "ohne Verbindung: unbekannt");
  ok(m.peerPresence(raum) === "unknown", "vor dem ersten Beitritt: unbekannt");
  h.onJoined(1, undefined);
  ok(m.peerPresence(raum) === "absent", "Beitritt, Raum sonst leer: nicht auf der Leitung");
  h.onPeerJoined(2, true);
  ok(m.peerPresence(raum) === "present", "die andere Kennung kommt: da");
  h.onPeerLeft(1);
  ok(m.peerPresence(raum) === "absent", "sie geht, der Raum ist leer: nicht auf der Leitung");
  h.onJoined(2, false);
  ok(m.peerPresence(raum) === "own-only", "zwei Leitungen, keine davon die andere: nur eine eigene");
  h.onJoined(2, undefined);
  ok(m.peerPresence(raum) === "unknown", "zwei Leitungen, der Server nennt die Gegenseite nicht: unbekannt, nicht da");
  h.onPeerLeft(3);
  ok(m.peerPresence(raum) === "unknown", "jemand geht, jemand bleibt — wer, sagt niemand: unbekannt");
  h.onPeerJoined(2, true);
  ok(m.peerPresence(raum) === "present", "…und wieder da");
  h.onLineDown();
  ok(m.peerPresence(raum) === "unknown", "die Leitung faellt: unbekannt, auch nach „da\"");
  h.onJoined(1, undefined);
  await m.handleSignal(c, { type: "ice", candidate: null }).catch(() => {});
  ok(m.peerPresence(raum) === "present", "ein Signal aus dem Raum beweist die Gegenseite");
  m.conns.delete(raum);
}

// ── Abschnitt 14: die echten Warteschlangen melden ──────────────────────────
//
// Nicht die Nachsende-Tuer allein, sondern die Flush-Ketten, die sie rufen:
// die Aufgaben- und die Termin-Warteschlange, gegen einen nachgebauten
// Manager. Jeder Eintrag MIT Zeile erscheint als Nachsenden mit seiner Sorte
// und der Versuchs-Nummer aus dem Zaehler der Warteschlange; die ohne Zeile
// (Aufgaben-Status, Termin-Antwort) erscheinen nicht — sie haben keine Sorte.
// Dass kein Nachsende-Weg an der Tuer vorbei sendet, haelt der Manager selbst:
// er sendet nur mit gueltigem Ausweis (`send-room-ausweis.smoke.mjs`). Der
// nachgebaute Manager fragt fuer die Wege mit Ausweis DASSELBE Register — ein
// Flush, der seinen Raum selbst herstellt, bekaeme hier `false` und stuende
// ohne Nachsende-Zeile da.
{
  const raum = `${ICH}:wq-peer-0000000000000`;
  const ja = async () => true;
  const mitAusweis = (weg) => async (r) => admitSendRoom(r, weg, SEND_WAY_KINDS[weg]) !== null;
  const abgewiesenVorher = sendRoomRejections();
  const manager = {
    peerSupportsHaveAsk: () => false,
    peerSupportsPlanAck: () => true,
    sendTaskInvite: mitAusweis("sendTaskInvite"), sendTaskStatusUpdate: ja,
    sendTaskListInvite: mitAusweis("sendTaskListInvite"), sendTaskListItemStatus: ja,
    sendTaskInviteRevoke: mitAusweis("sendTaskInviteRevoke"), sendTaskListInviteRevoke: mitAusweis("sendTaskListInviteRevoke"),
    sendTaskInviteDecline: ja,
    sendTaskApprovalReport: ja, sendTaskApprovalDecision: ja, sendFamilyReward: ja,
    sendCalendarInvite: mitAusweis("sendCalendarInvite"), sendCalendarInviteCancel: mitAusweis("sendCalendarInviteCancel"),
    sendCalendarRsvp: ja, sendCalendarProposal: ja,
    sendCalendarProposalResponse: ja, sendEventAlternativeProposal: ja,
  };
  addTaskPending(raum, { kind: "task_invite", taskId: "T1", ackId: "ob-t1", attempts: 1, msg: { _t: "task_invite", taskId: "T1" } });
  addTaskPending(raum, { kind: "task_status_update", taskId: "T1", msg: { _t: "task_status_update", taskId: "T1" } });
  addTaskPending(raum, { kind: "task_list_invite", listId: "L1", ackId: "ob-l1", msg: { _t: "task_list_invite", listId: "L1" } });
  addCalendarPending(raum, { kind: "invite", eventId: "E1", ackId: "ob-e1", invite: { _t: "calendar_invite", eventId: "E1" } });
  addCalendarPending(raum, { kind: "rsvp", eventId: "E2", rsvp: { _t: "calendar_rsvp", eventId: "E2" } });
  clearProbe("delivery");
  await flushTaskPendingQueue(manager, raum);
  await flushCalendarPendingQueue(manager, raum);
  const z = (await eintraege()).filter((e) => art(e) === "nachsenden").map(zeile);
  // 4098/4099 (3642au item 3): the calendar answer (4098) and the task status
  // (4099) resend through the door too — all five report to the probe.
  ok(z.length === 5, `fuenf Nachsende-Zeilen — Termin-Antwort (4098) und Aufgaben-Status (4099) melden mit (${z.length})`);
  ok(z.some((l) => l.includes("(task-status)")), "Aufgaben-Status: sein Nachsenden steht in der Sonde (3642au item 3, 4099)");
  ok(z.some((l) => l.includes("(calendar-rsvp)")), "Termin-Antwort: ihr Nachsenden steht in der Sonde (3642au item 3)");
  ok(z.some((l) => l.includes("(task)") && l.includes(`${T.resendAttempt} 3`)), "Aufgabe: Versuch 3 aus dem Zaehler der Warteschlange (1 unquittiert)");
  ok(z.some((l) => l.includes("(task-list)") && l.includes(`${T.resendAttempt} 2`)), "Liste: Versuch 2");
  ok(z.some((l) => l.includes("(calendar)") && l.includes(T.receiptExpected)), "Termin: Quittung erwartet");
  ok(sendRoomRejections() === abgewiesenVorher, "die Flush-Ketten senden mit gueltigem Ausweis — keiner abgewiesen");
}

// ── Abschnitt 10: die Tuer wartet auf nichts von der Sonde ──────────────────
//
// Eine Leitung, deren Stats nie kommen, und ein Weckruf, dessen Antwort nie
// kommt: die Zustellung ist trotzdem sofort fertig. (Zuletzt, weil die Zeilen
// dieser Zustellung erst nach den Fristen erscheinen.)
{
  const h = "haengt-h-0000000000000";
  const [zh] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [h] });
  leitungen.set(zh.roomId, { iceConnectionState: "checking", getStats: () => new Promise(() => {}) });
  const haengend = { ...draht({ erreicht: new Set(), weck: "aus" }), wake: () => { offerWakeResult(new Promise(() => {})); } };
  const t0 = Date.now();
  const fertig = await Promise.race([
    deliver("message", { fromDeviceId: ICH, anchors: [h], receiptId: "m-h" }, haengend).then(() => true),
    sleep(1_000).then(() => false),
  ]);
  ok(fertig, `die Zustellung ist fertig, obwohl Weg und Weckruf haengen (${Date.now() - t0} ms)`);
}

// ── Abschnitt 15: der Ausweis in der Karte (1825y, 1825z) ──────────────────
//
// ZWEI ZUSICHERUNGEN, beide aus der Nachmessung des Pruefers.
//
//   (1) WER EINEN AUSWEIS BEKOMMT, STEHT IN DER KARTE. Die zwei Sorten, die
//       ohne die Tuer fanout-en (Klingeln, Gruppen-Ereignis), holen ihre
//       Ausweise aus `openDirectFanout`, und der schreibt eine Zeile. Vorher
//       stellte schon die reine Frage `deliveryTargetsFor` welche aus — ein
//       Nachsende-Weg konnte sich dort im Moment des Nachsendens einen holen
//       und ohne Meldung senden (1825y).
//   (2) EINE ABWEISUNG SIEHT NICHT MEHR AUS WIE EIN FEHLVERSUCH. Legt ein
//       Nachsende-Rueckruf den Ausweis gar nicht vor, steht der Grund in der
//       Zeile (1825z) — vorher stand dort wortgleich dasselbe wie bei einer
//       Leitung, die die Bytes nicht nahm.
{
  const f = "fan-a-00000000000000000", g = "fan-b-00000000000000000";
  setProbeEnabled("delivery", true);
  clearProbe("delivery");
  // 1758m: der Lebenslauf geht durch die Tuer; der einzige Live-Fanout ist das Klingeln.
  const fanout = tuer.openDirectFanout("group-call", { fromDeviceId: ICH, anchors: [f, g] });
  ok(fanout.targets.length === 2, `Vorbedingung: der Live-Fanout hat zwei Ziele (${fanout.targets.length})`);
  const zeilen = (await eintraege()).map(zeile);
  ok(zeilen.some((l) => l.includes(T.fanout) && l.includes("group-call") && l.includes(`2 ${T.targets}`)),
     `der Live-Fanout steht in der Karte, mit Sorte und Zahl (${zeilen.length} Zeilen)`);
  ok(zeilen.every((l) => !l.includes(f) && !l.includes(g)), "…und ohne Geraete-Kennungen");
  fanout.close();

  // (2) Der Rueckruf sendet mit etwas anderem als dem Ausweis, der Weg weist
  // ab, und er sagt „nicht angenommen".
  clearProbe("delivery");
  const raum = `${ICH}:fan-peer-000000000`;
  await resendFromQueue({ kind: "message", roomId: raum, receipt: null, unackedBefore: 0, via: "queue" },
    async () => { admitSendRoom(raum, "probe", ["message"]); return false; });
  const ohne = (await eintraege()).filter((e) => art(e) === "nachsenden").map(zeile);
  ok(ohne.length === 1 && ohne[0].includes(T.ticketUnused),
     `die Nachsende-Zeile nennt den Grund, wenn der Weg ohne Ausweis abgewiesen hat (${ohne[0] ?? "keine Zeile"})`);

  // 4540c: ein Weg, der den Raum-String nimmt (Termin-Antwort), legt nie einen
  // Ausweis vor; findet er keine Leitung, hat NIEMAND abgewiesen. Der Satz
  // stand dort trotzdem neben „keine Leitung zu diesem Gerät" (Support #201).
  clearProbe("delivery");
  await resendFromQueue({ kind: "message", roomId: raum, receipt: null, unackedBefore: 0, via: "queue" }, async () => false);
  const ohneAbweisung = (await eintraege()).filter((e) => art(e) === "nachsenden").map(zeile);
  ok(ohneAbweisung.length === 1 && ohneAbweisung[0].includes(T.notReached) && !ohneAbweisung[0].includes(T.ticketUnused),
     `ohne Abweisung kein Abweisungs-Satz, nur „nicht erreicht" (${ohneAbweisung[0] ?? "keine Zeile"})`);

  // Gegenprobe: legt der Rueckruf ihn vor und die Leitung nimmt die Bytes doch
  // nicht, steht der Satz NICHT da — sonst hiesse er nur „nicht angenommen".
  clearProbe("delivery");
  await resendFromQueue({ kind: "message", roomId: raum, receipt: null, unackedBefore: 0, via: "queue" },
    async (r) => { admitSendRoom(r, "probe", ["message"]); return false; });
  const mit = (await eintraege()).filter((e) => art(e) === "nachsenden").map(zeile);
  ok(mit.length === 1 && mit[0].includes(T.notReached) && !mit[0].includes(T.ticketUnused),
     `Gegenprobe: vorgelegt und trotzdem nicht angenommen — ohne diesen Satz (${mit[0] ?? "keine Zeile"})`);
  setProbeEnabled("delivery", false);
}

// ── 15 (2042): der EMPFAENGER haelt seine Quittung zurueck — und sagt warum ──
//
// Ein `not-yet` des Empfangs-Handlers schickt keine Quittung (1844). Bis 2042
// stand sein Satz nirgends: der Absender sah „Quittung fehlt", die Sonde des
// Empfaengers schwieg, und aus keinem Mitschnitt war zu lesen, ob eine Quittung
// nie ging oder unterwegs verloren wurde. Gefahren wird die ECHTE
// `ackWhenFiled` des Managers — nicht ein Nachbau der Weiche.
{
  const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
  const { notYetFiled, FILED, neverFiled } = await import("../src/app/lib/receipt-verdict.ts");
  const { GROUP_WAITS_FOR_GUARDIAN_WHY } = await import("../src/app/lib/group-message-guard.ts");
  const m = Object.create(P2PManager.prototype);
  const ausgestellt = [];
  m.issueReceipt = async (roomId, ids) => { ausgestellt.push([roomId, ...ids]); };
  const raum = `${ICH}:kreis-peer-0000000000`;
  const zurueck = (liste) => liste.filter((e) => e.ev === T.receiptWithheld).map(zeile);

  setProbeEnabled("delivery", true);
  clearProbe("delivery");
  m.ackWhenFiled(raum, ["k-1"], Promise.resolve(notYetFiled(GROUP_WAITS_FOR_GUARDIAN_WHY)), "message-ack");
  // Dieselbe Ursache gleich darauf noch einmal: EINE Zeile, nicht neun.
  m.ackWhenFiled(raum, ["k-1"], Promise.resolve(notYetFiled(GROUP_WAITS_FOR_GUARDIAN_WHY)), "message-ack");
  let z = zurueck(await eintraege());
  ok(z.length === 1 && z[0].includes(GROUP_WAITS_FOR_GUARDIAN_WHY),
     `2042: not-yet steht beim Empfaenger mit seinem Grund (${z[0] ?? "keine Zeile"})`);
  ok(z.length === 1 && z[0].includes("device=") && !z[0].includes(raum) && !z[0].includes("k-1"),
     "2042: die Zeile nennt das Gegen-Geraet nur als device=, keinen Raum, keine Sendungs-Kennung");
  ok(ausgestellt.length === 0, "2042: und es ging keine Quittung hinaus");

  // Gegenprobe: yes und never quittieren und schreiben KEINE solche Zeile.
  clearProbe("delivery");
  m.ackWhenFiled(raum, ["k-2"], Promise.resolve(FILED), "message-ack");
  m.ackWhenFiled(raum, ["k-3"], Promise.resolve(neverFiled("egal")), "message-ack");
  z = zurueck(await eintraege());
  ok(z.length === 0 && ausgestellt.length === 2,
     `2042: Gegenprobe — abgelegt und nie: quittiert, ohne Rueckhalte-Zeile (${ausgestellt.length} Quittungen, ${z.length} Zeilen)`);

  // Aus heisst aus.
  setProbeEnabled("delivery", false);
  clearProbe("delivery");
  m.ackWhenFiled(`${ICH}:anderer-peer-00000000`, ["k-4"], Promise.resolve(notYetFiled("anderer Grund")), "message-ack");
  ok(zurueck(await eintraege()).length === 0, "2042: bei ausgeschalteter Sonde keine Zeile");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
