// Sende-Ziele aus dem behauptbaren Index (Aufgabe 1561).
//
// DER BEFUND. Der VOLLE Personen-Index vereinigt ueber die behauptbare
// Kontakt-Geraete-Liste — Absicht, fuer Anzeige und Zuordnung ist eine falsche
// Liste aergerlich, nicht gefaehrlich (1500 hat ihn dafuer Zeile fuer Zeile so
// gelassen). An ihm hingen aber auch SENDE-ZIELE: wer sich hineinvereinigt,
// wurde zum Empfaenger, ohne dass an dieser Stelle je eine Berechtigung gefragt
// wurde. Einwaerts fragt seit 1500b jede Pruefstelle den Beweis-Modus, auswaerts
// fragte niemand — **S13**, nicht S17.
//
// GEMESSEN VOM TESTER (1561e), sechs Stellen ueber sechs Verfassungen: in JEDER
// Angriffs-Verfassung stand der Angreifer im Ziel. Beim Gruppen-Anruf blieb es
// dabei nicht beim Klingeln — die aufgeloesten Ziele wandern als
// `memberDeviceIds` in die Raum-Allowlist des Signaling-Servers: der Fremde
// DURFTE beitreten, bekam den Anruf-Schluessel und sah die Teilnehmer-Liste.
//
// WAS DIESER LAUF FESTNAGELT, in zwei Haelften:
//
//  A) DIE ZEILEN. Die sechs gemessenen Stellen plus die siebte, die der Tester
//     beim Messen gefunden hat (`resolveCallTargets` las die ROHE Roster-Liste
//     DANEBEN — sie fasste den Index gar nicht an, `provenOnly` aenderte dort
//     nichts). Gefahren werden die ECHTEN Funktionen, nicht Nachbauten: die
//     Ziel-Auffaecherung der Familien-Belohnung, der Nachliefer-Rebuilder ueber
//     die echte Registry, der 1:1-Anruf-Fan-out, und fuer die drei Stellen in
//     `App.tsx` genau der Ausdruck, den `App.tsx` heute aufruft (dass sie ihn
//     wirklich aufruft, haelt Abschnitt 7 am Quelltext fest — eine gruene Zeile
//     hier sagt sonst nichts darueber, ob DIE Stelle diese Tuer benutzt).
//
//  B) DIE BAUFORM. Der Sinn des Umbaus ist nicht, dass sieben Stellen jetzt
//     richtig fragen — es ist, dass eine ACHTE nicht mehr aus Versehen falsch
//     fragen kann (**S12**, **A20**). Abschnitt 6 zaehlt darum JEDE Tuer zum
//     Behauptbaren im ganzen `src/`-Baum gegen eine benannte Liste. Wer eine
//     neue aufmacht, wird rot; wer eine Liste stehen laesst, die es nicht mehr
//     gibt, ebenfalls (eine Erlaubnis ohne Treffer ist ein Nicht-Treffer, und
//     ein Nicht-Treffer ist keine Messung — 1375).
//
//  C) DER ECHTE VERSAND. Abschnitt 8 faehrt `fanOutText` gegen einen Manager,
//     der jeden `send()` mitschreibt. A und B lesen ZIEL-MENGEN ab; das ist
//     nicht dasselbe wie „der Text geht nur dorthin", und eine Sende-Stelle,
//     die ihre Ziele anderswo herholt, saehe dort genauso gruen aus.
//
//  ABSCHNITT 7 IST SEIT 1661b EINE KETTE, NICHT EIN AUFRUF. Der Gruppen-Anruf
//  fragt nicht mehr `deliveryFanOut` selbst, sondern die ZEILE `group-call` der
//  Zustell-Tabelle, und deren Spalte 1 (`person-devices`) loest ueber diese Tuer
//  auf. Die Zusage ist unveraendert; sie wird ueber zwei Glieder eingeloest, und
//  beide werden geprueft — das zweite aus dem ECHTEN Modul, nicht aus einer
//  Abschrift. Gemessen (je 3 Laeufe, jeder an SEINEM Halt):
//    N1  App.tsx faellt auf `deliveryFanOut` zurueck   -> ROT 3/3, „…aus der Zeile `group-call`"
//    N2  die Zeile `group-call` -> `anchor-only`       -> ROT 3/3, „…faechert ueber die Empfaenger-Tuer auf"
//    N3  `person-devices` holt einen anderen Index     -> ROT 3/3, „…holt seinen Index wirklich aus dieser Tuer"
//  heil davor und danach je 3/3 gruen.
//
//  WAS DIESER LAUF NICHT DECKT — die andere Wand desselben Raums (1606). Alles
//  hier bewacht, WER den behauptbaren Satz LESEN darf. Der Beweis-Index hat
//  daneben eine SCHREIB-Seite, und die ist eine eigene Klasse: ein Riegel an den
//  Lesern kann sie nicht fassen, egal wie vollstaendig die Leser-Liste wird.
//  Gemessen (1561af, in 1606 nachgestellt) genuegte EIN Aufruf eines exportierten
//  Setzers, um einen Fremden in alle fuenf Sende-Mengen zu stellen — und dieser
//  Lauf blieb dabei vollstaendig gruen, weil an seiner Wand nichts passiert war.
//  Die Schreib-Seite hielt seit 1606 ein eigener Smoke (im Schnitt 2870a69d geloescht).
//  Wer hier gruen sieht, hat die Schreib-Seite NICHT mitgeprueft.
//
//  UND DIE ZWEITE BLINDE STELLE — DIE EBENE (1648). Abschnitt 6c fragt an der
//  EXPORT-Grenze: „was gibt dieses Modul heraus". Eine Komponente, die ihre
//  Empfaenger INNERHALB ihrer selbst auffaechert und nach aussen nur JSX gibt,
//  laesst sich damit lueckenlos einordnen und ist trotzdem eine Sende-Stelle.
//  GEMESSEN (1648e): aus dem vollen Index in `KreisScreen.tsx` entstehen DREI
//  Ziel-Mengen, und ein Fremder steht in allen dreien — waehrend die beiden
//  Einordnungen hier „reine Anzeige" und „endet hier" sagten und dieser Lauf
//  dabei gruen blieb. Der Riegel erzwingt, DASS eingeordnet ist; ob der GRUND
//  traegt, kann er bauartbedingt nicht sehen. Wer eine Einordnung schreibt,
//  leitet sie darum nicht aus der Rueckgabe-Art ab, sondern misst sie —
//  `art: "leck"` ist die Schublade fuer das, was dabei herausfaellt.
//
//  UND DIESELBE EBENE, DREIMAL NACHGEMESSEN (1650). Der Tester hat die uebrigen
//  Einordnungen durchgesehen und DREI weitere Gruende gefunden, die nicht
//  tragen — alle mit derselben Naht wie der Kreis-Fall: der Grund misst die
//  EXPORT-GRENZE oder die RICHTUNG, waehrend die Wirkung an einer anderen
//  Stelle DERSELBEN Datei hinausgeht. Was aus ihnen wurde, steht hier, weil die
//  Eintraege selbst es nicht mehr koennen:
//
//   1. `menschen.ts` („eine falsche Faltung ist aergerlich, nicht
//      gefaehrlich"): woertlich richtig — eine behauptete Kennung erreicht die
//      Ausgabe nicht, der Vertreter kommt aus einem echten Eintrag. Falsch war
//      die HARMLOSIGKEIT: die Faltung entscheidet, WELCHER von zwei ECHTEN
//      Kontakten die Zeile ist, und an der Zeilen-Kennung haengt Chat und Anruf
//      (`handleMenschenOpenChat`/`handleMenschenStartCall` nehmen `entry.id`).
//      Gemessen: aus zwei Zeilen wird eine, die Zeile des anderen ist WEG, und
//      die verbleibende traegt dessen Ungelesen-Zaehler und Vorschau bei der
//      Kennung des Behauptenden — steuerbar ueber den gewuerfelten
//      Fingerabdruck. Repariert in 1650b (die Faltung nimmt den Beweis-Modus);
//      die drei Eintraege dazu sind darum GANZ WEG statt berichtigt — die Tuer
//      ist zu.
//   2. Der EINGANG (`native-call-gate` → `delivery-wake` → `use-p2p-handlers`,
//      „einwaerts, hinaus geht dort nichts"): die Richtungs-Behauptung trug
//      nicht. Das Ergebnis von `resolveWakeupRoom` geht durch
//      `requestDeliveryFrom` in `sendWakeup(…, 'deliver')` — in DERSELBEN Datei.
//      Ende zu Ende gefahren (1650e, echter Signaling-Server): der Rueck-Weckruf
//      kommt beim Unbeteiligten an, ohne die Behauptung nicht. Dasselbe Set
//      trug das Anruf-Empfaenger-Gate und den an die native Huelle gespiegelten
//      Satz — am GESPERRTEN Bildschirm (1652c). Repariert in 1650g; auch hier
//      sind die Eintraege weg, weil die Tuer weg ist.
//   3. `contact-tombstone-prune` („einer zu viel ist folgenlos, hinaus geht
//      nichts"): geht doch etwas hinaus, naemlich `GET /whoami/<id>` je
//      Kandidat. Dieser Eintrag BLEIBT — es ist dieselbe Klasse wie `watchIds`
//      (eigener Server, keine Nutzlast), es wird nichts umgestellt, und der
//      Grund ist berichtigt statt entfernt.
//
//  DIE LEHRE UEBER DIE DREI HINAUS: eine Einordnung, die aus der RUECKGABE-ART
//  („gibt JSX/boolean/void zurueck") oder aus der RICHTUNG („einwaerts")
//  abgeleitet ist, belegt gar nichts. Beides beschreibt die Export-Grenze; die
//  Wirkung sitzt daneben. Wer eine Einordnung schreibt, benennt darum, WAS an
//  dieser Stelle hinausgeht oder sich aendert, und misst es.
//
//  B2) DAS INVENTAR (Abschnitt 6b, aus dem Gegenmessen 1561aa). Haelfte B
//     zaehlte die Zugaenge EINZELN auf — und eine Aufzaehlung ist so
//     vollstaendig wie der Tag, an dem sie entstand. Der Tester hat mit genau
//     diesem Riegel eine VIERTE Tuer gruen durchgefahren
//     (`getAllContactRosters`: dieselben rohen Geraete, nur fuer alle Kontakte
//     auf einmal — der breitere Weg, waehrend der Riegel den schmalen fing).
//     Seither wird nicht der naechste Zugang geraten, sondern das Inventar der
//     Heimat-Datei festgenagelt: ein neuer Export wird rot, bis ihn jemand
//     einordnet, und ein als `roh` eingeordneter braucht seine Tuer. Aus „an
//     den Riegel denken" wird „am Riegel vorbeikommen" (**S12**, **A20**).
//
//     UND DIE ERHEBUNG DARF NICHT AN DER SCHREIBWEISE HAENGEN (1561ag). Die
//     erste Fassung las `^export function` aus dem Quelltext und war blind fuer
//     `export const rawDevicesOf = (id) => …` — gemessen vom Tester, derselbe
//     Zugang, nur anders geschrieben, blieb gruen. Ein weiteres Muster waere
//     derselbe Fehler eine Ebene tiefer gewesen; darum kommt die Liste jetzt
//     aus dem Modul-Namensraum, der ueberhaupt keine Schreibweisen kennt. Die
//     fuenf Mutanten unten sind die Probe darauf: `class` und der
//     weitergereichte Export standen auf keiner Liste, die ich haette schreiben
//     koennen — sie fallen trotzdem.
//
//  B3) UND DIE TUEREN GENAUSO (1561aj). Dieselbe Frage eine Tuer weiter: die
//     Namens-Tueren wurden als Aufruf-Text gesucht (`/getContactDevices\s*\(/`)
//     und hingen damit an der Schreibweise der AUFRUF-Stelle. Gemessen (CEO,
//     von mir nachgestellt): `import { … as lookup }`, eine Zwischendatei
//     `export { … as lookup } from …` und deren Aufrufer waren alle drei
//     UNSICHTBAR. Gesucht wird darum nicht mehr der Aufruf, sondern der WEG —
//     die Import-Anweisung, die ein Modul in ESM ueberhaupt erst hereinholt.
//     Wie die Bindung danach heisst, ist gleichgueltig.
//
//     Zwei Tueren bleiben Text-Muster, und das ist kein Rest: `provenOnly:
//     false` ist ein Argument-WERT, der rohe Speicher-Schluessel eine
//     Zeichenkette — keine von beiden hat einen Namen, den ein Import binden
//     koennte.
//
//  B4) UND DIE IMPORTE LIEST JETZT DER UEBERSETZER (1561al). B3 hat die Frage
//     von „wie ist der Aufruf geschrieben" auf „wie ist der Import geschrieben"
//     verschoben — und das war IMMER NOCH eine Aufzaehlung von Syntax. Der
//     Beleg dafuer ist nicht, dass eine weitere Form gefunden wurde, sondern
//     WIE: durch Lesen der Muster, in Minuten, zweimal hintereinander. Der
//     Riegel zerlegt TypeScript darum nicht mehr selbst, sondern fragt
//     `ts.createSourceFile` — den Parser, den dieser Baum ohnehin benutzt.
//     `typescript` ist eine bestehende devDependency, es kommt keine neue
//     Abhaengigkeit dazu (**P2**).
//
//     BEIM UMBAU SELBST GEFUNDEN, und das ist die Waesche, die eine Kette
//     wertlos macht: eine Weiterreichung OHNE `from` (`import { X } from tuer;
//     export { X as Y };`) trug die Tuer nicht weiter. Gemessen: die
//     Zwischendatei fiel, ihr AUFRUFER nicht. Dasselbe galt fuer
//     `export default X` und `export const Y = X`. Alle drei gefasst.
//
//  B5) DIE ERLAUBNIS-GRENZE (Abschnitt 6c, 1561ap/aq). Der Graph folgt Namen —
//     und wo eine ERLAUBTE Datei die Sache in einen NEUEN Namen packt, endete
//     er. Gemessen und im Baum belegt: `allowedCallRooms` laeuft ueber alle
//     Kontakte, ruft je Kontakt den weiten Satz und gibt die Raeume ROH heraus;
//     ihre drei Aufrufer standen in keiner Liste. Ohne jede Mutation, heute.
//
//     Der Riegel fing dabei nie nichts — die erlaubte Datei selbst war immer
//     sichtbar. Unsichtbar wurde alles DAHINTER, sobald jemand sie begruendet,
//     und das Begruenden ist genau der Ablauf, den dieser Riegel vorschreibt:
//     seine eigene Mechanik machte die Waesche moeglich.
//
//     Antwort: dasselbe Inventar wie 6b, an der Grenze der Erlaubnis. Wer eine
//     Tuer erreicht und selbst etwas exportiert, ordnet diesen Export ein —
//     entweder ist er SELBST eine Tuer (dann werden seine Aufrufer gezaehlt),
//     oder er steht in GRENZE mit einem Satz, warum bei ihm nichts durchgeht.
//     JE EXPORT, nicht je Datei: `call-targets.ts` exportiert beides, die weite
//     und die enge Fassung; eine Ansteckung ueber die ganze Datei machte 7
//     Importeure falsch rot.
//
//  B6) DIE MUSTER-TUEREN HATTEN DIESE FORTPFLANZUNG NICHT (Befund des CEO,
//     1561as). B5 loest die Waesche fuer MODUL-Tueren — und genau dort lag die
//     naechste Naht: die Fortpflanzung setzte auf NAMEN auf, also begann der
//     Tuer-Besitz bei einer MUSTER-Tuer nirgends. `provenOnly: false` ist ein
//     Argument-WERT, der rohe Speicher-Schluessel eine ZEICHENKETTE — daran
//     kann kein Import binden.
//
//     Gemessen: eine Huelle in `menschen.ts` ueber `collapsePersons` — die
//     einzige Stelle mit `provenOnly: false` dort, und sie ist PRIVAT — gibt
//     Kennungen heraus, ein Aufrufer bezieht von ihr: 4 von 4 Laeufen GRUEN.
//     Dieselbe Huelle an einer Modul-Tuer war rot. Die Naht lag also nicht an
//     einer Schreibweise, sondern an der ART der Tuer — die Stelle, an der man
//     am wenigsten sucht, weil oben ausdruecklich steht, dass diese zwei Tueren
//     bewusst Muster bleiben.
//
//     Antwort: ihr Besitz beginnt bei der DEKLARATION, in deren Quelltext das
//     Muster steht; danach laeuft dieselbe Fortpflanzung wie bei einer
//     Modul-Tuer. Eine Naht zwischen „Modul-Tuer" und „Muster-Tuer" waere genau
//     die Stelle, an der der Naechste stolpert.
//
//     Das brachte SECHS Exporte zum Vorschein — nicht uneingeordnet,
//     UNSICHTBAR. Zwei sind eine eigene Art (`faltung`): der behauptbare Satz
//     entscheidet dort nur die Gruppierung, jede Kennung der Ausgabe kommt aus
//     den Eintraegen selbst (`mergePersonBucket` waehlt den Vertreter aus
//     `[...list]`, der Index dient nur als Sortier-Schluessel — nachgesehen,
//     nicht geglaubt). Zwei waren die GEGENRICHTUNG (`sperre`): im Cloud-Backup
//     stand der rohe Schluessel in einer Sperr-Liste, also um abgewiesen zu
//     werden. Seit 3835ay haelt die der Kern (`backup_sources.rs`); im Web
//     nennt ihn niemand mehr, die Art bleibt fuer den naechsten solchen Fall.
//
//     UND INNERHALB DER DATEI (beim Messen selbst gefunden): eine PRIVATE
//     Hilfsfunktion mit der Tuer und eine exportierte Huelle darueber waren
//     4 von 4 Laeufen gruen. Der Tuer-Besitz pflanzt sich darum erst ueber
//     beliebig viele private Zwischenschritte fort, und danach wird gefragt,
//     welcher EXPORT ihn hat. Das brachte fuenf weitere Exporte zum Vorschein,
//     die vorher niemand gesehen hatte.
//
//  WAS DER RIEGEL NICHT KANN (**A17**, gemessen statt behauptet): einen
//  dynamischen Import mit BERECHNETEM Pfad aufloesen — den gibt es zur
//  Uebersetzungszeit nicht. Feste Zeichenketten sind gefasst, und was ein
//  dynamischer Import wirklich entnimmt, wird aus dem Quelltext gelesen statt
//  ihm den ganzen Namensraum zuzuschreiben (`.then(({ x }) => …)` und
//  `const { x } = await import(…)`); erst wenn sich das nicht ablesen laesst,
//  gilt streng der ganze Namensraum.
//
//  UND WAS ER ALSO ZUSAGT — die Zusage schrumpft mit dem Wissen (1561an/aq):
//  nicht „eine neue Sende-Stelle KANN NICHT mehr aus Versehen falsch fragen"
//  (ein Allsatz mit Ausnahmen ist keiner), sondern: **keine Schreibweise und
//  kein Umpacken verbirgt eine Tuer — nicht der Aufruf, nicht der Import, nicht
//  eine Huelle in einer erlaubten Datei, nicht eine private Zwischenstufe.**
//  Wer eine Tuer erreicht, steht in einer Liste; wer sie weiterreicht, muss es
//  hinschreiben. Was bleibt, ist der berechnete Pfad.
//
//  D) DIE PRIVATEN GERAETE-NAMEN. Abschnitt 9 haelt `peerProfilesFor` fest —
//     dieselbe Bauform, aber die Zusage stand dort schon ueber der Funktion und
//     hielt nicht. Nicht jede Nutzlast ist eine Nachricht: hier geht ein Datum
//     ueber einen DRITTEN hinaus, naemlich der Name, den ich privat fuer dessen
//     Geraet vergeben habe.
//
// DIE GEGENRICHTUNG STEHT IN JEDER VERFASSUNG DANEBEN (**A9**): das EHRLICHE
// Zweitgeraet des Verwalters muss weiter im Ziel stehen. Ein Riegel, der den
// Fremden aussperrt und den ehrlichen Verwalter mitnimmt, ist keine Reparatur.
// Der Preis, den die Enge trotzdem hat (ein ehrliches Zweitgeraet OHNE
// beglaubigte Liste), ist gemessen (1561e) und hat sein eigenes Deckblatt
// (1562) — hier absichtlich nicht als Zusicherung festgehalten, eine Zeile auf
// den heutigen Zustand wuerde beim Reparieren rot und den Deploy aufhalten.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt (`npx tsx` gegen den Baum):
//   heiler Baum                                          8 von  8 Laeufen gruen
//   Beglaubigungs-Filter der ROHEN Liste weg             4 von  4 rot ( 2 Pruefungen)
//   die Empfaenger-Tuer baut den VOLLEN Index            4 von  4 rot (14 Pruefungen)
//   `peerStillInvolved` zurueck auf den vollen Index     4 von  4 rot ( 4 Pruefungen)
//   Anruf-Fan-out liest die rohe Liste DANEBEN           4 von  4 rot ( 3 Pruefungen)
//   eine neue Tuer in einer nicht gelisteten Datei       4 von  4 rot ( 1 Pruefung)
//   ein Listen-Eintrag mit falscher Anzahl               4 von  4 rot ( 1 Pruefung)
//   `message-fanout` lenkt auf den WEITEN Satz um        4 von  4 rot ( 2 Pruefungen)
//   `peerProfilesFor` zurueck auf die ROHE Liste       4 von  4 rot ( 2 Pruefungen)
//   neue Sende-Stelle ueber `getAllContactRosters`      4 von  4 rot ( 1 Pruefung)
//   neue Sende-Stelle ueber den ROHEN Speicher          4 von  4 rot ( 1 Pruefung)
//   ein neuer Export in der Heimat-Datei, je Schreibweise:
//     `export const`  (der Fall des Testers)           4 von  4 rot ( 1 Pruefung)
//     `export function`                                4 von  4 rot ( 1 Pruefung)
//     `export class`                                   4 von  4 rot ( 1 Pruefung)
//     `export let`                                     4 von  4 rot ( 1 Pruefung)
//     `export { x as y } from …` (weitergereicht)      4 von  4 rot ( 1 Pruefung)
//   TUEREN, Schreibweise der Aufruf-Stelle (1561aj) — die ersten zwei sind
//   Gegenproben: sie waren schon rot und belegen, dass die Messung misst:
//     direkter Import + Aufruf                         4 von  4 rot ( 1 Pruefung)
//     Namensraum-Import (`ns.getContactDevices()`)     4 von  4 rot ( 1 Pruefung)
//     ALIASIERTER Import (`… as lookup`)               4 von  4 rot ( 1 Pruefung)
//     Zwischendatei (`export { … as lookup } from`)    4 von  4 rot ( 1 Pruefung)
//     deren AUFRUFER, Zwischendatei ausdruecklich
//       erlaubt — er faellt fuer sich                  4 von  4 rot ( 1 Pruefung)
//     zweistufige Kette, jedes Glied einzeln benannt   4 von  4 rot ( 3 Pruefungen)
//     Stern-Reexport (`export * from`)                 4 von  4 rot ( 3 Pruefungen)
//     dynamischer Import mit fester Zeichenkette       4 von  4 rot ( 2 Pruefungen)
//     eine Tuer in einer Datei mit NUL-Byte            4 von  4 rot ( 1 Pruefung)
//   TUEREN, Schreibweise des IMPORTS (1561al, Parser statt Muster):
//     gemischt `import Helper, { … }` an der Tuer      4 von  4 rot ( 1 Pruefung)
//     dieselbe Form MIT Alias                          4 von  4 rot ( 1 Pruefung)
//     `export { X as Y }` ohne `from`, dann der
//       AUFRUFER bei ausdruecklich erlaubter
//       Zwischendatei                                  4 von  4 rot ( 1 Pruefung)
//     `export default X`, dann der Aufrufer            4 von  4 rot ( 1 Pruefung)
//     `export const Y = X`, dann der Aufrufer          4 von  4 rot ( 1 Pruefung)
//   ERLAUBNIS-GRENZE (1561aq):
//     dem gefundenen Aufrufer die Erlaubnis nehmen      4 von  4 rot ( 1 Pruefung)
//     Huelle in erlaubter Datei, nicht eingeordnet      4 von  4 rot ( 1 Pruefung)
//     dieselbe Huelle als Tuer → ihr AUFRUFER faellt    4 von  4 rot ( 2 Pruefungen)
//     Wert-Buendel in erlaubter Datei                   4 von  4 rot ( 1 Pruefung)
//     PRIVATE Hilfsfunktion + exportierte Huelle        4 von  4 rot ( 1 Pruefung)
//   MUSTER-TUEREN (1561as, gemessen gegen c680053a):
//     gesund, ohne Mutant                               8 von  8 GRUEN
//     Huelle ueber die private Muster-Stelle + Aufrufer  1 von  1 rot
//     zwei private Spruenge dazwischen                   1 von  1 rot
//     ein GRENZE-Eintrag entfernt                        1 von  1 rot
//     ein GRENZE-Eintrag OHNE Treffer                    1 von  1 rot
//     dieselbe Huelle an einer MODUL-Tuer (Gegenprobe)   1 von  1 rot
//     durchgehende UMBENENNUNG des Helfers          GRUEN GEBLIEBEN (Absicht)
//   DIE KREIS-ANKER (1648g, Abschnitt 7, gemessen gegen 0b95ba24):
//     Taschengeld zurueck auf die Anzeige-Faltung       1 von  1 rot ( 1 Pruefung)
//     Momente-Fanout zurueck auf den vollen Index       1 von  1 rot ( 2 Pruefungen)
//     Bereiche zurueck auf die Anzeige-MENGE            1 von  1 rot ( 1 Pruefung)
//     die Empfaenger-Tuer aus dem Schnappschuss         1 von  1 rot ( 2 Pruefungen)
//     durchgehende UMBENENNUNG aller SECHS Bindungen GRUEN GEBLIEBEN (Absicht)
//
// DER DRITTE KREIS-MUTANT IST DER GRUND FUER DIE ERBEN-KETTE. Er ist der
// naheliegendste Rueckfall ueberhaupt — eine Sende-Stelle greift die
// ANZEIGE-Menge statt der Empfaenger-Menge —, und er nennt den vollen Index
// mit keinem Wort: `memberDevicesWithMe` liest eine Menge, die ihn zwei
// Schritte weiter liest. Ein Riegel, der nur den Koerper durchsucht, blieb
// dabei GRUEN (beim Bauen gemessen, nicht ueberlegt). Gefragt wird darum nach
// der KETTE: wer einen Erben des vollen Index aufruft, indiziert oder an ihm
// eine Eigenschaft liest, ist selbst einer. 13 Bindungen haengen heute daran,
// keine der drei Sende-Mengen.
//
// AN WELCHEM HALT DIE KREIS-MUTANTEN STERBEN: M1 an „Taschengeld haengt
// nirgends am vollen Index", M3 an der Bereichs-Zeile, M4 an „beide Indizes
// stehen im Schnappschuss" (und zusaetzlich am Tuer-Zaehler aus Abschnitt 6).
// M2 faellt an ZWEI Halten — der Auffaecherungs-Zaehler geht auf 2 UND die
// Momente-Zeile —, und das ist kein Ueberfluss: der Zaehler faengt eine neue
// Auffaecherung ueberall in der Datei, die Momente-Zeile nur diese eine
// Stelle. Keine der beiden deckt die andere.
//
// DIE UMBENENNUNG IST DIE PROBE AUF DEN GANZEN ABSCHNITT: `personIndex`,
// `deliveryIndex`, die zwei Falt- und die zwei Empfaenger-Bindungen sind Namen,
// die 1648g gerade erst vergeben hat. Stuenden sie hier fest, wuerde der Lauf
// bei jedem Umbenennen falsch rot. Gemessen: alle sechs durchgehend umbenannt
// (47 neue Vorkommen, 0 alte uebrig), Lauf GRUEN — der Abschnitt liest die
// Bindungen aus der Quelle, statt sie zu kennen.
//
// DER LETZTE IN DER TABELLE IST DER WICHTIGSTE: er MUSS gruen bleiben. Wer
// `collapsePersons` durchgehend in `faltePersonen` umbenennt, macht niemandem
// etwas kaputt — wuerde dieser Lauf davon rot, zeigte er auf einen Namen statt
// auf die Zusage, und ein Eintrag, der bei fremden Umbauten falsch rot wird,
// wird irgendwann weggeklickt statt gelesen. Gemessen: alt=0 neu=2 im Baum,
// Lauf gruen.
//
// AN WELCHEM HALT JEDER STIRBT (1562at — zwei am selben Halt lassen den Rest
// unbelegt): Huelle, zwei Spruenge und „Eintrag entfernt" fallen an
// 6c-„jeder Export … ist eingeordnet"; „Eintrag OHNE Treffer" an
// 6c-„kein Grenz-Eintrag ohne Treffer"; die Modul-Tuer-Gegenprobe an
// 6-„keine unbenannte Tuer zum Behauptbaren" (und zusaetzlich an der Grenze).
// Drei Halte, drei Mutanten. Die zwei Spruenge fallen bewusst am selben Halt
// wie die Huelle — sie belegen nicht einen weiteren Halt, sondern die TIEFE
// der Fortpflanzung. UNBELEGT bleibt die Gegenprobe „der Durchgang findet
// ueberhaupt umgepackte Tueren (25)": die kann kein App-Mutant rot machen, sie
// schlaegt nur an, wenn der ganze Durchgang nichts mehr findet.
//
// DIE GEMISCHTE FORM COMPILIERT AN DER TUER SELBST HEUTE NICHT — gemessen mit
// `tsc --noEmit`: TS1192, „has no default export". Sie ist trotzdem gefasst,
// denn der UMWEG compiliert sehr wohl: eine Zwischendatei mit Default-Export
// gab in derselben Messung keine einzige Uebersetzer-Meldung. Ein Schutz, der
// nur haelt, weil ein Modul heute zufaellig keinen Default-Export hat, haengt
// vom Zufall ab.
//
// DER LETZTE IST KEINE SPITZFINDIGKEIT. `space-role-matrix-signature.ts` und
// `ui/motion.tsx` enthalten ein NUL-Byte (als Schluessel-Trenner, voellig
// regulaer) und fallen damit aus jeder baumweiten `rg`-Trefferliste heraus —
// STILL, ohne Fehler. Gemessen: `grep -rl` findet dort 0 Treffer auf ein ganz
// normales Wort, waehrend dieser Lauf die eingebaute Tuer 4 von 4 mal rot
// meldet. Der Scan liest die Dateien selbst (`readFileSync` ueber den
// Verzeichnis-Gang) statt zu greppen — sonst haette er einen blinden Fleck
// ausgerechnet in der Haus-Domaene.
//
// WAS DIE TUER-ERHEBUNG NICHT FASST (**A17**, Restflaeche): ein dynamischer
// Import mit BERECHNETEM Pfad (`import(irgendeinPfad)`) laesst sich statisch
// nicht aufloesen. Feste Zeichenketten sind gefasst (siehe oben); in `src/`
// gibt es heute ueberhaupt keinen dynamischen Import dieser Module.
//   ein ROHER Zugang verliert seine Tuer                4 von  4 rot ( 2 Pruefungen)
//
// DER LETZTE IST DER GRUND FUER ABSCHNITT 8 UND FUER DIE DRITTE TUER. Er blieb
// bis 1561p VOLLSTAENDIG GRUEN: `resolveAllKnownRooms` reicht den weiten Satz
// FERTIG heraus, ein Aufrufer muss keine der beiden anderen Tueren mehr
// anfassen — und gezaehlt wurden nur die. Im Sende-Lauf landete der Text dabei
// nachweislich in Mallorys Raum. Von den zwei Pruefungen, die ihn heute fangen,
// kommt eine aus dem Struktur-Riegel und eine aus Abschnitt 8: die zweite ist
// die einzige im ganzen Lauf, die den TEXT misst statt einer Ziel-Menge.
//
// Und einer trifft Abschnitt 8 NICHT, obwohl er ein echtes Leck ist: der
// Beglaubigungs-Filter (Mutant 1) faellt nur ueber Abschnitt 4. Dort kommt der
// Fremde ueber die ROHE Liste herein, in Abschnitt 8 ueber den Index — zwei
// Wege, zwei Deckungen, keine ersetzt die andere.
// Jeder Mutant wurde vor dem Lesen seines Ergebnisses im Baum nachgewiesen — ein
// Mutant, der gar nicht greift, meldet dasselbe Gruen wie ein heiler Riegel.
//
// ZWEI DAVON SIND DIE GEGENPROBE AUF HAELFTE B (die letzten beiden): ohne sie
// koennte Abschnitt 6 gruen bleiben, waehrend er gar nichts mehr haelt.
//
// UND EINER TRAEGT WENIGER, ALS ER AUSSIEHT: der erste faellt nur ueber ZWEI
// Pruefungen, beide aus Abschnitt 4. Das ist kein Versehen, sondern die Lage —
// die rohe Liste ist der Weg, den der Personen-Index gar nicht beruehrt, und
// genau darum sieht ihn keine der uebrigen Verfassungen. Wer Abschnitt 4
// kuerzt, weil er 'dasselbe wie oben' aussieht, nimmt die einzige Deckung
// dieser Zeile mit.
//
// WIE VERLAESSLICH DIE ZWEI NEUEN ABSCHNITTE SIND (1650, gemessen gegen
// f0ebfcc0 + diesen Umbau; `npx tsx` gegen den Baum, je 3 Laeufe):
//   heiler Baum                                          3 von  3 GRUEN
//   `native-call-gate` zurueck auf den WEITEN Satz        3 von  3 rot
//   `isUnknownSender` zurueck auf die ROHE Liste          3 von  3 rot
//   Menschen-Faltung zurueck auf den vollen Index         3 von  3 rot
//   `legacyRosterAnchors` nennt JEDEN Eintrag ohne Beleg  3 von  3 rot
//   der Beleg schliesst den Alt-Eintrag nicht mehr aus    3 von  3 rot
//   private Hilfsfunktion `collect` umbenannt        GRUEN GEBLIEBEN (Absicht)
//
// AN WELCHEM HALT JEDER STIRBT — zwei am selben Halt lassen den Rest unbelegt
// (1562at). Der WEITE Satz faellt dreifach: an 6-„keine unbenannte Tuer", an
// 6c-„jeder Export … ist eingeordnet" UND an den Tueren 1/3 in Abschnitt 10.
// `isUnknownSender` faellt AUSSCHLIESSLICH an Tuer 2 in Abschnitt 10 — und
// genau er ist der Grund, warum es diesen Abschnitt gibt: die Entscheidung
// „ist dieser Absender ein Fremder" beruehrt gar keine Tuer und ist strukturell
// unsichtbar. Die Faltung faellt an 6/6c (hier) und zusaetzlich an den
// Angriffs-Zeilen in `tests/person-identity.smoke.mjs` (Abschnitt 3c, dort 3
// von 3 rot) — der laeuft heute allerdings in KEINEM Gate, ist also
// Dokumentation des Effekts, nicht die Absicherung. Die zwei S15-Mutanten
// fallen an je einer eigenen Zeile in Abschnitt 11 (Auswahl bzw. Ausschluss).
//
// UND EIN MUTANT IST DABEI GESTORBEN, OHNE ETWAS ZU BELEGEN: das Alt-Merkmal
// `attested` beim Anheben des Belegs mit wegzuraeumen liess den Lauf 3 von 3
// GRUEN — ein Eintrag MIT Beleg faellt ohnehin schon heraus. Die Zeile ist
// darum nicht abgesichert worden, sondern entfernt (**A17**: wer den Schaden
// nicht benennen kann, hat den Befund).
//
// DER LETZTE MUSS GRUEN BLEIBEN, wie oben: wer `collect` durchgehend umbenennt,
// macht niemandem etwas kaputt. Gemessen: alt=4 neu=4 im Baum, Lauf gruen.
//
// NACHGEMESSEN NACH DER ZUSAMMENFUEHRUNG mit `f2d18198` (1648g — dort sind
// `KreisScreen.tsx` und DIESE Datei angefasst worden, beide liegen im Weg
// dieses Laufs). Die Zahlen oben beschreiben den Baum davor; wiederholt wurden
// darum die zwei Mutanten, deren Rot-Werden durch die beruehrten Stellen laeuft:
// der weite Satz in `native-call-gate` (rot, dieselben vier Halte) und
// `isUnknownSender` zurueck auf die rohe Liste (rot, weiterhin nur an Tuer 2).
// Der heile Stand bleibt gruen, 0 Einordnungen `leck`.
//
// Laeuft als:  npx tsx tests/delivery-targets.smoke.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, dirname } from "node:path";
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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");
// 1606: die zwei fluechtigen Toepfe des Beweis-Index liegen jetzt bei ihrer
// Herkunft, nicht mehr im Index-Modul — dort hatten sie exportierte Setzer.
const { clearServerVerbuende } = await import("../src/app/lib/signal/guardian-targets.ts");
const { clearProvenKinship } = await import("../src/app/lib/group-actor-proof.ts");
const { buildDeliveryIndex, deliveryFanOut } = await import("../src/app/lib/delivery-targets.ts");
const { DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");
const { familyRewardTargets } = await import("../src/app/lib/family-rewards.ts");
const { resolveCallTargets, resolveAllKnownRooms } = await import("../src/app/lib/call-targets.ts");
const { fanOutText } = await import("../src/app/lib/message-fanout.ts");
const { admitSendRoom } = await import("../src/app/lib/send-room.ts");
const { SEND_WAY_KINDS } = await import("../src/app/lib/p2p-manager.ts");
const { setPeerDeviceName } = await import("../src/app/lib/peer-device-names.ts");
// Als NAMENSRAUM, nicht einzeln: Abschnitt 6b zaehlt daraus die Exporte der
// Heimat-Datei ab. Derselbe Modul-Zugriff fuer beides — was der Lauf benutzt und
// was er zaehlt, kann so nicht auseinanderlaufen.
const heimatNs = await import("../src/app/lib/contact-device-rosters.ts");
const { getContactDevices, getAttestedContactDevices } = heimatNs;
const { registerTaskContactRebuilders } = await import("../src/app/lib/task-invitations.ts");
// 1650: die drei EINGANGS-Tueren — Abschnitt 10 misst sie, statt sie nur
// einzuordnen. `deriveRoomId` ist dieselbe Ableitung, die auch die App nimmt.
const { deriveRoomId } = await import("../src/app/auth/share.ts");
const { allowedCallRooms, computeCallContactsPayload } = await import("../src/app/lib/native-call-gate.ts");
const { isUnknownSender, shouldDropIncomingFrom } = await import("../src/app/lib/menschen-unknown.ts");
const { getContactRebuilder } = await import("../src/app/lib/contact-delivery.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";
const FULL = { provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" };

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
 * `guardian-bypass-roster.smoke.mjs` (**A13**), damit beide Laeufe dieselben
 * Verfassungen herstellen und nicht zwei Aufbauten auseinanderdriften.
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

/** Kanonische Formen aus `device-roster-share.ts` gespiegelt — fuer die ANGRIFFE. */
function canonicalRoster(devices, updatedAt) {
  const sorted = [...devices]
    .map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d.isMain === true }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ devices: sorted, updatedAt });
}
function canonicalAttestation(senderDeviceId, devices, updatedAt) {
  const sorted = devices
    .filter((d) => !!d.deviceId && !!d.publicKeyJwk && !!d.accountKeyCert)
    .map((d) => ({
      id: d.deviceId,
      key: JSON.stringify({ kty: d.publicKeyJwk?.kty, crv: d.publicKeyJwk?.crv, x: d.publicKeyJwk?.x, y: d.publicKeyJwk?.y }),
      cert: d.accountKeyCert,
      main: d.isMain === true,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return "aregoland-contact-device-roster:v1:" + JSON.stringify({ sender: senderDeviceId, devices: sorted, updatedAt });
}
/**
 * Eine Liste VON HAND bauen. Fuer die Angriffe unverzichtbar: ein Angreifer
 * schreibt seinen eigenen Client und ist an unseren Absende-Weg nicht gebunden —
 * eine Liste, in der das eingekopierte Fremd-Geraet KEINE Beglaubigung traegt,
 * kommt aus `buildMyDeviceRosterMessage` gar nicht heraus (1501k).
 */
async function forgeRoster(signer, acct, signerCert, devices, updatedAt = STAMP) {
  const canonical = canonicalRoster(devices, updatedAt);
  const asKey = (jwk) => ({ keyType: "jwk", privateKeyJwk: jwk });
  return {
    _t: "device_roster",
    senderDeviceId: signer.deviceId,
    devices,
    updatedAt,
    signature: await signData(asKey(signer.privateKeyJwk), canonical),
    accountKeyJwk: acct.publicKeyJwk,
    accountSignature: await signData(asKey(acct.privateKeyJwk), canonical),
    accountKeyCert: signerCert,
    rosterAttestation: await signData(asKey(acct.privateKeyJwk), canonicalAttestation(signer.deviceId, devices, updatedAt)),
  };
}

/** Die Welt des KINDES: eigene Identitaet mit `is_child`, Verwalter-Anker, Kontakte. */
async function asChild(guardianId, contactIds) {
  clearServerVerbuende();
  clearProvenKinship();
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Kind",
    is_child: true, guardians: [guardianId],
  }));
  store.set("aregoland_guardian_anchors", JSON.stringify([{ id: guardianId, updatedAt: "2026-01-01T00:00:00.000Z" }]));
  store.set("aregoland_contacts", JSON.stringify(
    contactIds.map((id) => ({ deviceId: id, displayName: "X", addedAt: "2026-01-01T00:00:00.000Z" })),
  ));
  store.set("aregoland_fsk", JSON.stringify({ level: 12, verified: true }));
  // Eine Aufgabe, zu der das Verwalter-Erstgeraet eingeladen ist — Grundlage
  // fuer den Nachliefer-Rebuilder (Stelle 5).
  store.set("aregoland_tasks", JSON.stringify([{
    id: "t1", title: "Muell", done: false, createdAt: "2026-01-01T00:00:00.000Z",
    invitedMembers: [{ deviceId: guardianId, name: "Mama", status: "accepted" }],
  }]));
  return me;
}

// ── Die Personen bauen (jede in ihrer eigenen localStorage-Welt) ─────────────
store.clear();
const guardian = await buildPerson(2);           // Verwalter: Handy + PC
const [gHandy, gPc] = guardian.devices;
ok(!!guardian.msg?.rosterAttestation, "Vorbedingung: der ehrliche Verwalter legt den Beweis bei");

store.clear();
const attacker = await buildPerson(1);           // ein Kontakt des Kindes
const [mallory] = attacker.devices;

store.clear();
const bystander = await buildPerson(1);          // ein voellig Unbeteiligter
const [nobody] = bystander.devices;

// Weg 1: der Angreifer stellt das Verwalter-Geraet neben seines und
// unterschreibt ECHT mit seinem eigenen Schluessel (1414bn).
store.set("aregoland_account_devices", JSON.stringify({
  [mallory.deviceId]: { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
  [gHandy.deviceId]: { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: guardian.certs[gHandy.deviceId] },
}));
store.delete("aregoland_account_devices_share_sig");
const claimMsg = await buildMyDeviceRosterMessage();
ok(claimMsg?.devices?.length === 2, "Vorbedingung Weg 1: die behauptete Liste fuehrt das Verwalter-Geraet mit");

// ── Die sechs Sende-Stellen, jede einmal abgelesen ──────────────────────────
//
// (1)(5)(6) sind die ECHTEN Funktionen. (2)(3)(4) sind der Ausdruck, den
// `App.tsx` heute aufruft — WORTGLEICH, und dass sie ihn wirklich aufruft haelt
// Abschnitt 8 fest. Nachgebaut ist hier nichts.
const rebuilder = (() => {
  registerTaskContactRebuilders({ sendTaskInvite: async () => true });
  return getContactRebuilder("task_invite");
})();
ok(typeof rebuilder === "function", "Vorbedingung: der echte task_invite-Rebuilder ist registriert");

async function stellen(childId, guardianIds) {
  const [g0] = guardianIds;
  return {
    // 1 — Familien-Belohnung / Taschengeld-Runde (die vom Tester gemessene).
    belohnung: familyRewardTargets(childId).sort(),
    // 2 — Start-Abgleich der Familien-Runde: das Kind sendet seine
    //     VERWALTER-LISTE an seine Verwalter (App.tsx).
    verwalterListe: deliveryFanOut([childId, ...guardianIds], { exclude: childId }).sort(),
    // 3 — Gruppen-Anruf, Klingel-Ziele (App.tsx). Diese Menge wandert unten als
    //     `memberDeviceIds` in die Raum-Allowlist des Servers.
    klingeln: deliveryFanOut(guardianIds, { exclude: childId }).sort(),
    // 4 — Klingel-Abbruch an die Geschwister eines Teilnehmers (App.tsx).
    abbruch: buildDeliveryIndex().devicesOf(g0).filter((id) => id !== g0).sort(),
    // 5 — Nachliefern des Aufgaben-Pakets (echter Rebuilder ueber die Registry).
    nachliefernFremd: await rebuilder("r1", "t1", mallory.deviceId),
    nachliefernEhrlich: await rebuilder("r2", "t1", gPc.deviceId),
    // 6 — 1:1-Anruf-Fan-out (echte Funktion; speist ueber `message-fanout` auch
    //     jede Nachricht und jede Datei).
    anruf: resolveCallTargets(childId, g0).map((t) => t.deviceId).sort(),
  };
}

/** Steht `wen` in einer der sechs Mengen? */
function drin(s, wen) {
  return s.belohnung.includes(wen) || s.verwalterListe.includes(wen) || s.klingeln.includes(wen)
    || s.abbruch.includes(wen) || s.anruf.includes(wen);
}
function melde(name, s) {
  console.log(`     ${name}: belohnung=${s.belohnung.length} verwalterListe=${s.verwalterListe.length} `
    + `klingeln=${s.klingeln.length} abbruch=${s.abbruch.length} anruf=${s.anruf.length} `
    + `nachliefern(fremd)=${s.nachliefernFremd} nachliefern(ehrlich)=${s.nachliefernEhrlich}`);
}

// ── 1. V0 — die Grundlinie, kein Angriff ────────────────────────────────────
console.log("\n── 1. V0: Grundlinie (beglaubigte Verwalter-Liste, kein Angriff) ──");
{
  const child = await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg), "Vorbedingung: die echte Verwalter-Liste liegt beim Kind");
  const s = await stellen(child.deviceId, [gHandy.deviceId]);
  melde("V0", s);
  ok(!drin(s, mallory.deviceId), "V0: der Angreifer steht in KEINER der Sende-Mengen");
  // Die Gegenrichtung: das ehrliche Zweitgeraet MUSS ueberall stehen.
  ok(s.belohnung.includes(gPc.deviceId), "V0: ehrliches Verwalter-Zweitgeraet in der Belohnung");
  ok(s.verwalterListe.includes(gPc.deviceId), "V0: ehrliches Zweitgeraet in der Verwalter-Liste");
  ok(s.klingeln.includes(gPc.deviceId), "V0: ehrliches Zweitgeraet im Klingeln");
  ok(s.abbruch.includes(gPc.deviceId), "V0: ehrliches Zweitgeraet im Klingel-Abbruch");
  ok(s.anruf.includes(gPc.deviceId), "V0: ehrliches Zweitgeraet im 1:1-Anruf");
  ok(s.nachliefernEhrlich === "sent", "V0: dem ehrlichen Zweitgeraet wird nachgeliefert");
  ok(s.nachliefernFremd === "gone", "V0: dem Angreifer wird nicht nachgeliefert");
}

// ── 2. V2α — die ECHTE Verwalter-Liste weitergereicht ───────────────────────
// Der schwere Weg: er heilt nicht, das Hebel-2-Veto greift nie, und er verlangt
// kein Koennen — nur die Bytes weiterschicken, die der Angreifer ohnehin hat.
// Gemessen (1561e) stand der Angreifer hier an ALLEN SECHS Stellen im Ziel.
console.log("\n── 2. V2α: die echte Verwalter-Liste weitergereicht ──");
{
  const child = await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg), "Vorbedingung: die echte Verwalter-Liste liegt beim Kind");
  ok(await handleIncomingDeviceRoster(mallory.deviceId, guardian.msg), "V2α: die weitergereichte Liste faellt nicht still durch (P16)");
  // Die Verfassung MESSEN, nicht annehmen: im VOLLEN Index muss der Angreifer
  // jetzt wirklich dieselbe Person sein wie der Verwalter. Ohne diese Zeile
  // koennte der Rest gruen bleiben, weil der Angriff gar nicht stattfand.
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(mallory.deviceId) === full.personIdOf(gHandy.deviceId),
     "Vorbedingung: im VOLLEN Index ist der Angreifer jetzt dieselbe Person wie der Verwalter");
  const s = await stellen(child.deviceId, [gHandy.deviceId]);
  melde("V2α", s);
  ok(!s.belohnung.includes(mallory.deviceId), "V2α: Angreifer NICHT in den Belohnungs-Zielen");
  ok(!s.verwalterListe.includes(mallory.deviceId), "V2α: Angreifer bekommt die Verwalter-Liste des Kindes NICHT (R2)");
  ok(!s.klingeln.includes(mallory.deviceId), "V2α: Angreifer NICHT in den Klingel-Zielen (und damit nicht in der Raum-Allowlist)");
  ok(!s.abbruch.includes(mallory.deviceId), "V2α: Angreifer NICHT im Klingel-Abbruch");
  ok(!s.anruf.includes(mallory.deviceId), "V2α: Angreifer NICHT im 1:1-Anruf-Fan-out (und damit nicht im Chat-Fan-out)");
  ok(s.nachliefernFremd === "gone", "V2α: dem Angreifer wird das Aufgaben-Paket NICHT nachgeliefert");
  // Und die Gegenprobe in DERSELBEN Verfassung.
  ok(s.anruf.includes(gPc.deviceId) && s.belohnung.includes(gPc.deviceId),
     "V2α Gegenprobe: das ehrliche Verwalter-Zweitgeraet traegt trotz Weiterreichen");
  ok(s.nachliefernEhrlich === "sent", "V2α Gegenprobe: dem ehrlichen Zweitgeraet wird weiter nachgeliefert");
}

// ── 3. V1 — Weg 1, die Verwalter-Liste FEHLT (das offene Fenster) ───────────
// Jedes frische Kind-Geraet ist in dieser Verfassung. Der Angreifer traegt das
// Verwalter-Geraet in seine EIGENE Liste und unterschreibt ECHT.
console.log("\n── 3. V1: behauptete Liste, Verwalter-Liste fehlt ──");
{
  const child = await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, claimMsg), "V1: die behauptete Liste faellt nicht still durch (P16)");
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(mallory.deviceId) === full.personIdOf(gHandy.deviceId),
     "Vorbedingung: im VOLLEN Index ist der Angreifer dieselbe Person wie der Verwalter");
  const s = await stellen(child.deviceId, [gHandy.deviceId]);
  melde("V1", s);
  ok(!drin(s, mallory.deviceId), "V1: der Angreifer steht in KEINER der fuenf Ziel-Mengen");
  ok(s.nachliefernFremd === "gone", "V1: dem Angreifer wird nichts nachgeliefert");
}

// ── 3b. V1c — Weg 1 OHNE Beglaubigung am Fremd-Geraet (die Luecke aus 1501k) ─
// Der Unterschied zu V1 ist eine einzige weggelassene Beglaubigung, und er
// verschiebt, WAS den Riegel haelt: mit Beglaubigung faellt das Fremd-Geraet an
// Glied 4, ohne schon aus `attestableDevices`. In beiden Faellen bleibt eine
// beglaubigte Liste uebrig, in der das Verwalter-Geraet UNbeglaubigt mitliegt —
// wer den Filter je Geraet auf die ganze Liste lockert, oeffnet hier wieder.
console.log("\n── 3b. V1c: Weg 1 ohne Beglaubigung am Fremd-Geraet ──");
{
  const child = await asChild(gHandy.deviceId, [mallory.deviceId]);
  const bare = await forgeRoster(mallory, attacker.acct, attacker.certs[mallory.deviceId], [
    { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
    { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: false, updatedAt: STAMP },
  ]);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, bare), "V1c: faellt nicht still durch (P16)");
  const stored = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[mallory.deviceId] ?? {};
  ok((stored.devices ?? []).some((d) => d.deviceId === gHandy.deviceId),
     "Vorbedingung: das Verwalter-Geraet liegt im Eintrag des Angreifers");
  // 1606m: ueber die API gelesen — der Schluss steht nicht mehr auf der Platte,
  // dort liegt der BELEG. Gemessen wird damit, was die App benutzt.
  const belegt = getAttestedContactDevices(mallory.deviceId).map((d) => d.deviceId);
  ok(belegt.length > 0 && !belegt.includes(gHandy.deviceId),
     "Vorbedingung: der Eintrag ist beglaubigt — aber NICHT fuer das Verwalter-Geraet");
  const s = await stellen(child.deviceId, [gHandy.deviceId]);
  melde("V1c", s);
  ok(!drin(s, mallory.deviceId), "V1c: der Angreifer steht in KEINER Ziel-Menge (Filter je Geraet)");
  ok(s.nachliefernFremd === "gone", "V1c: dem Angreifer wird nichts nachgeliefert");
}

// ── 4. Die SIEBTE Stelle: die rohe Roster-Liste, ganz ohne Index ────────────
// Vom Tester beim Messen gefunden (1561e) und der Grund, warum ein Riegel am
// Index allein nicht reicht: `resolveCallTargets` las `getContactDevices`
// DANEBEN. Ein ganz normales Konto, kein Kind, kein Verwalter — Mallory schreibt
// die Kennung eines Unbeteiligten ohne jedes Zertifikat in seine EIGENE Liste,
// und der Unbeteiligte stand in den Anruf-Zielen. `provenOnly` am Index aenderte
// daran NICHTS. Der 1:1-Anruf-Fan-out speist ueber `message-fanout` auch jede
// Nachricht und jede Datei: der Unbeteiligte bekam sie mit.
console.log("\n── 4. Die rohe Roster-Liste (normales Konto, kein Kind) ──");
{
  clearServerVerbuende();
  clearProvenKinship();
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
  }));
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: mallory.deviceId, displayName: "M", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  const vorher = resolveCallTargets(me.deviceId, mallory.deviceId).map((t) => t.deviceId);
  ok(vorher.length === 1 && vorher[0] === mallory.deviceId, "vor dem Angriff: genau ein Ziel (das bekannte Geraet)");

  const forged = await forgeRoster(mallory, attacker.acct, attacker.certs[mallory.deviceId], [
    { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
    { deviceId: nobody.deviceId, publicKeyJwk: nobody.publicKeyJwk, isMain: false, updatedAt: STAMP },
  ]);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, forged), "die Liste mit dem Unbeteiligten wird angenommen (P16)");
  // Die Vorbedingung MESSEN: liegt der Unbeteiligte wirklich in der ROHEN
  // Liste? Sonst prueft die Zeile darunter eine Lage, die es nicht gibt — und
  // ein Nicht-Treffer ist keine Messung (1375).
  const roh = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[mallory.deviceId] ?? {};
  ok((roh.devices ?? []).some((d) => d.deviceId === nobody.deviceId),
     "Vorbedingung: der Unbeteiligte liegt in der rohen Liste des Angreifers");
  ok(!(roh.attested ?? []).includes(nobody.deviceId),
     "Vorbedingung: und er ist dort NICHT beglaubigt");

  const nachher = resolveCallTargets(me.deviceId, mallory.deviceId).map((t) => t.deviceId);
  ok(!nachher.includes(nobody.deviceId), "der Unbeteiligte steht NICHT in den Anruf-/Chat-Zielen");
  ok(nachher.length === 1, "es bleibt beim einen adressierten Geraet");

  // Und die Gegenprobe, die zeigt, dass der Lauf den Angriff ueberhaupt
  // herstellen KANN: der WEITE Satz (Eingangs-Filter, Outbox-Aufraeumen) traegt
  // ihn weiter — dort ist das Absicht, dort geht nichts hinaus.
  const weit = resolveAllKnownRooms(me.deviceId, mallory.deviceId).map((t) => t.deviceId);
  ok(weit.includes(nobody.deviceId),
     "Gegenprobe: im WEITEN Satz steht er sehr wohl — der Angriff ist hergestellt, nur die Sende-Seite ist zu");
}

// ── 5. Der Anker faellt nie weg (P16) ──────────────────────────────────────
// Die Enge darf nur BEHAUPTETE Geschwister kosten. Was ein Nutzer adressiert
// hat, muss adressiert bleiben — sonst waere die Reparatur ein zweites Loch.
console.log("\n── 5. Der Anker bleibt (P16) ──");
{
  const child = await asChild(gHandy.deviceId, [mallory.deviceId]);
  // Gar keine Liste: der Verwalter ist trotzdem Ziel, ueberall.
  const s = await stellen(child.deviceId, [gHandy.deviceId]);
  melde("ohne jede Liste", s);
  ok(s.belohnung.includes(gHandy.deviceId), "ohne Liste: der Verwalter bleibt Belohnungs-Ziel");
  ok(s.verwalterListe.includes(gHandy.deviceId), "ohne Liste: der Verwalter bekommt die Verwalter-Liste");
  ok(s.klingeln.includes(gHandy.deviceId), "ohne Liste: der Verwalter wird angeklingelt");
  ok(s.anruf.includes(gHandy.deviceId), "ohne Liste: der Verwalter ist 1:1-Anruf-Ziel");
  ok(s.nachliefernEhrlich === "gone" || s.nachliefernEhrlich === "sent", "ohne Liste: das Nachliefern entscheidet, statt zu werfen");
  ok((await rebuilder("r3", "t1", gHandy.deviceId)) === "sent", "ohne Liste: dem Verwalter selbst wird nachgeliefert (exakte Kanal-Gleichheit)");
}

// ── 6. Struktur: die Tueren zum Behauptbaren ───────────────────────────────
// Der Sinn des Umbaus ist nicht, dass sieben Stellen richtig fragen — es ist,
// dass eine achte nicht mehr aus Versehen falsch fragen kann. Hier wird darum
// der ganze `src/`-Baum gezaehlt.
console.log("\n── 6. Struktur-Riegel: jede Tuer zum Behauptbaren ist benannt ──");
const SRC = new URL("../src/", import.meta.url).pathname;
const REPO = new URL("../", import.meta.url).pathname;

/** Die Heimat der geteilten Kontakt-Listen — dort duerfen alle Wege stehen. */
const HEIMAT = "src/app/lib/contact-device-rosters.ts";

/** Die Wege zu einer Auffaecherung, die eine Gegenseite BEHAUPTEN kann. */
const TUEREN = [
  { name: "voller Personen-Index", muster: /provenOnly:\s*false/g, heimat: "src/app/lib/person-identity.ts" },
  { name: "rohe Kontakt-Geraeteliste", modul: HEIMAT, export: "getContactDevices" },
  // Die DRITTE Tuer, und die unauffaelligste: `resolveAllKnownRooms` reicht den
  // weiten Satz FERTIG heraus — wer sie importiert, braucht keine der beiden
  // Tueren oben mehr anzufassen. GEMESSEN (1561p): lenkt man `message-fanout`
  // darauf um, geht jede 1:1-Nachricht und jede Datei wieder an den weiten
  // Satz, im Sende-Lauf landete der Text nachweislich in Mallorys Raum — und
  // dieser Lauf blieb dabei VOLLSTAENDIG GRUEN. Ein Riegel, der nur die
  // Bau-Teile zaehlt und das fertige Teil nicht, haelt genau bis zum ersten
  // `import` (**A20**).
  { name: "weiter Satz (resolveAllKnownRooms)", modul: "src/app/lib/call-targets.ts", export: "resolveAllKnownRooms" },
  // Die VIERTE, und sie ist die BREITERE (Befund des Testers, 1561aa):
  // `getAllContactRosters` liefert dieselben rohen `devices` wie
  // `getContactDevices`, nur fuer alle Kontakte auf einmal — und ist damit der
  // natuerliche Griff, wenn jemand ueber Kontakte laeuft statt einen einzelnen
  // nachzuschlagen. Gemessen: eine neue Sende-Stelle darueber holt den
  // Unbeteiligten ins Ziel (2 statt 1), und dieser Riegel blieb dabei GRUEN.
  { name: "alle rohen Kontakt-Listen", modul: HEIMAT, export: "getAllContactRosters" },
  // Die FUENFTE ist keine Funktion, sondern der Speicher selbst. Sie steht hier
  // nicht als Theorie („man kann jede Abstraktion umgehen"), sondern weil es
  // HAUSBRAUCH ist: `person-identity.ts` liest `aregoland_contacts` genau so,
  // mit Begruendung. Heute hat sie null Aufrufer — genau darum ist jetzt der
  // billige Moment, sie zuzunageln.
  { name: "roher Roster-Speicher", muster: /aregoland_contact_device_rosters/g, heimat: HEIMAT },
  // UMGEPACKTE TUEREN (1561aq). Der Riegel folgt Namen; wo eine erlaubte Datei
  // die Sache in einen neuen Namen packt, endet er.
  //
  // HIER STANDEN BIS 1650 DREI, JETZT IST ES EINE — und der Grund ist nicht,
  // dass die anderen zwei ueberfluessig waren, sondern dass sie GESCHLOSSEN
  // sind. `allowedCallRooms` und `computeCallContactsPayload`
  // (`native-call-gate.ts`) packten den WEITEN Satz um; seit 1650 speisen sie
  // sich aus `resolveCallTargets`, also aus belegten Geraeten plus dem Anker.
  // Damit fuehren sie zu keiner behauptbaren Auffaecherung mehr und gehoeren
  // nicht in diese Liste — eine Tuer, die keine ist, macht den Begriff weich.
  //
  // Die Absicherung geht dabei nicht verloren, sie wird schaerfer: holt jemand
  // `resolveAllKnownRooms` dorthin zurueck, hat `native-call-gate.ts` keinen
  // ERLAUBT-Eintrag mehr und der Lauf wird ROT — statt eine bestehende
  // Einordnung zu erben, die dann wieder das Falsche behauptet (**S12**).
  { name: "Verwalter-Empfaenger (guardianRecipients)", modul: "src/app/lib/guardian-relay-crypto.ts", export: "guardianRecipients" },
  // Die SIEBTE, dazugekommen mit 1589: `purgePersonLocally` faltet den vollen
  // Index selbst auf (`provenOnly: false` steht in ihrem Rumpf, nicht beim
  // Aufrufer) und gibt die getilgten Geraete-Kennungen als `deviceIds` HERAUS.
  // Sie ist damit dieselbe Bauform wie `allowedCallRooms` es bis 1650 war: eine
  // erlaubte Datei packt die rohe Sache in einen neuen Namen, und dahinter
  // endet der Riegel (1561ap).
  //
  // WARUM NICHT `endet-hier` IN DER GRENZE: dort steht der Satz „es kommt keine
  // Kennung heraus". Hier kommt eine heraus — eine Behauptung eines Dritten
  // faltet ein fremdes Geraet in `devicesOf` und damit in die Rueckgabe. Was
  // die drei heutigen Aufrufer damit tun, ist lokal (Raeume trennen, React-
  // Staende auffrischen); dass es lokal BLEIBT, sagt aber nicht die Funktion,
  // sondern der Aufrufer — und genau darum werden die Aufrufer gezaehlt statt
  // der Funktion eine Zusage zu geben, die sie nicht halten kann (**S13**).
  //
  // GEMESSEN (1719, gegen 1d3d2806): heiler Baum gruen. Erlaubnis fuer `App.tsx`
  // entfernt -> ROT am Halt „keine unbenannte Tuer". Ein neuer Aufrufer in einer
  // nicht gelisteten Datei, der die Kennungen weiterreicht
  // (`device-directory.ts`) -> ROT an ZWEI verschiedenen Halten: „keine
  // unbenannte Tuer" (die Datei) und „jeder Export, der eine Tuer beruehrt" (der
  // neue Export). Den dritten Halt („keine verwaiste Erlaubnis") belegt der
  // Anlass selbst: mit dem alten `App.tsx`-Eintrag war genau er rot.
  { name: "getilgte Geraete-Kennungen (purgePersonLocally)", modul: "src/app/lib/person-purge.ts", export: "purgePersonLocally" },
];

/**
 * Wer die Tuer benutzen darf, wie oft, und WARUM. Die Anzahl steht mit dabei:
 * eine neue Stelle in einer schon gelisteten Datei wird sonst nicht rot, und
 * `App.tsx` ist gross genug, dass genau das passieren wuerde.
 *
 * `offen` heisst: die Frage an dieser Stelle ist NICHT abgeschlossen — die
 * Stelle faechert Empfaenger aus einer behauptbaren Liste auf, und entweder
 * sind weder ihr Leck noch der Preis ihrer Enge gefahren (**A17**), oder eine
 * gemessene Folge liegt noch als eigenes Deckblatt da, das der Eintrag nennt.
 * Sie steht hier, damit sie niemand vergisst, nicht weil sie in Ordnung waere.
 *
 * `entwurf` heisst: GEMESSEN, und roh zu lesen ist hier der Entwurf und kein
 * Rest — entweder hat die Verengung auf die belegte Liste einen gemessenen
 * Preis (ein ehrlicher Empfaenger faellt heraus), oder sie hat keinen
 * Gegenstand (der rohe Zweig erzeugt nichts, was eine Berechtigung truege).
 * WELCHER der zwei Gruende gilt, steht im Eintrag, und ebenso die Restflaeche
 * (**P14**) — wer die zwei Gruende verwechselt, traegt die falsche Begruendung
 * weiter.
 *
 * `leck` ist die andere Haelfte und die schwerere: nicht ungemessen, sondern
 * GEMESSEN ERREICHBAR — an dieser Stelle kommt ein Fremder nachweislich ins
 * Ziel. Sie wird laut genannt (Abschnitt 6c, am Ende) statt rot zu werden: die
 * Reparatur ist beauftragt, und ein rotes Gate haelt die Auslieferung ALLER an,
 * auch die der Reparatur selbst. Ein `leck`-Eintrag nennt darum beides — die
 * Messung, auf der er steht, und das Deckblatt, das ihn wieder abraeumt.
 */
const ERLAUBT = [
  { datei: "src/app/lib/call-targets.ts", tuer: "voller Personen-Index", n: 1, art: "aufraeumen",
    warum: "resolveAllKnownRooms — der WEITE Satz, und er hat seit 1650 GENAU EINEN Zweck: das Outbox-Aufraeumen bei Text-Korrektur und Loeschen (`App.tsx`, zwei Stellen). Hier geht nichts hinaus, und der weite Satz ist dort nicht geduldet, sondern richtig: gefragt wird „was koennte je hineingeraten sein“, nicht „wer darf“ — ein vor der Verengung eingereihter Eintrag laege im engen Satz nicht mehr und ginge beim naechsten Flush als ALTE Fassung raus (**S15**). BIS 1650 STAND HIER ZUSAETZLICH „Eingangs-Filter der nativen Huelle“ — den gibt es nicht mehr: `native-call-gate.ts` nimmt seit 1650 `resolveCallTargets`, der Name steht dort nur noch im Kommentar, der genau diese Ablösung erklaert. Gemessen (1565g, nachgezaehlt gegen origin/main): zwei Aufrufer, beide Outbox, mit Gegenprobe dass die Suche auch NEIN sagen kann" },
  { datei: "src/app/lib/call-targets.ts", tuer: "rohe Kontakt-Geraeteliste", n: 1, art: "aufraeumen",
    warum: "dieselbe Funktion, dieselbe Begruendung — auch diese Zeile deckt nur noch die zwei Outbox-Aufrufer" },
  { datei: "src/app/components/KreisScreen.tsx", tuer: "voller Personen-Index", n: 1, art: "anzeige",
    warum: "ZURUECK-ENTSTEHUNG: aus diesem Index entstanden bis 1648g INNERHALB der Komponente DREI Sende-Ziel-Mengen: die Gruppen-Bereiche ueber `devicesOfPerson` → `groupMemberDevicesById` → `memberDevicesWithMe` (Pinnwand, Bringliste, Umfrage, Stundenplan, Kosten, Budget, Momente-Beitrag), `pocketTargetsFor` und `momentFanoutTargets` — und ein Fremder, der die echte Geraete-Liste eines Mitglieds bloss WEITERREICHTE, stand in allen dreien (Tester 1648e). SEIT 1648g nicht mehr: die drei Mengen kommen aus `delivery-targets.ts`, dieser Index speist nur noch die ANZEIGE (Faltung, Namen, Zuordnung) — dort ist eine falsche Liste aergerlich, nicht gefaehrlich (1500). Gegengemessen auf beiden Formeln nebeneinander (32 Pruefungen, 0 rot, zwei Laeufe mit frischen Schluesseln): Weg 2α kommt ALT in Bereichen und Momenten durch, NEU in keiner der drei Mengen; der Anker und das belegte Zweitgeraet bleiben stehen. Abschnitt 7 haelt fest, dass die Sende-Stellen dort auch wirklich greifen" },
  { datei: "src/app/lib/task-invitations.ts", tuer: "voller Personen-Index", n: 1, art: "zuordnung",
    warum: "isSenderAccountBound beantwortet 'dieselbe Person?'; die BERECHTIGUNG daneben fragt isSenderAccountProven" },
  { datei: "src/app/lib/guardian-relay-outbox.ts", tuer: "rohe Kontakt-Geraeteliste", n: 3, art: "offen",
    warum: "ZWEI STELLEN, UND DIE SCHUBLADE HAT SICH MIT 1989 GEAENDERT. Hier stand `anzeige` mit dem Satz „rostersComplete zaehlt nur, OB jeder Verwalter eine Liste geliefert hat — der Inhalt entscheidet nichts“. Seit 1989 entscheidet er: `rostersComplete` vergleicht die ZAHL der bekannten Geraete mit der Zahl, die ein Verwalter-Geraet unterschrieben ueber sein Konto sagt, und erst wenn sie aufgeht, verschwindet eine wartende Kinderschutz-Meldung. Eine untergeschobene rohe Zeile macht die Menge groesser und damit `complete` wahr, wo es falsch waere — dieselbe Rechnung wie bei `use-p2p-handlers.ts` eine Zeile weiter, und darum dieselbe Schublade. GEMESSEN (1583bp, echter Quittungs-Weg, echte Schluessel): die untergeschobene Zeile HEBT EINEN SCHUTZ AUF, DEN ES SEIT 1989 GIBT — Verwalter hat 2 Geraete, das Kind kennt 1, Quittung sagt 2: bleibt liegen; dieselbe Lage mit untergeschobener Zeile: weg. Einen NEUEN Weg, eine Meldung zu verlieren, eroeffnet sie nicht: ohne jede Zeile genuegt schon eine Quittung ganz ohne Zahl (alter Client), und der Eintrag ist ebenso weg. Einwerfen kann die Zeile nur ein Verwalter mit veraendertem Client (1583h: in den Topf `account_device` kommt sonst nichts). Die ZWEITE Richtung — eine aufgeblasene Kontogroesse in einer gueltig unterschriebenen Quittung haelt die Warteschlange des Kindes dauerhaft fest, auch gegenueber dem anderen Verwalter — ist KEINE Tuer zum behauptbaren Index (die Zahl prueft der Schluessel aus der Zeile des Quittierenden, und die hat ein rechtmaessiges Verwalter-Geraet ohnehin) und laeuft als Deckblatt 2207; ihretwegen bleibt diese Schublade `offen`. Die zweite Stelle ist `noteAccountSize`: sie raeumt beim Schreiben den kleinen Zahlen-Speicher auf (behalten wird, was zu einem heutigen Verwalter-Geraet gehoert). Die dritte ist `logHeldEntry` (1989f): sie sucht die groesste genannte Konto-Zahl zusammen, um zwischen zwei Sonden-Woertern zu waehlen. In beiden entsteht kein Ziel und keine Berechtigung — eine untergeschobene Zeile haelt eine Zahl laenger im Speicher bzw. schreibt ein anderes technisches Wort in den geraete-lokalen Mitschnitt. Die ZAHL ersetzt die naechste Quittung (`noteAccountSize` bildet kein Maximum), IHRE FOLGE NICHT: ein inzwischen blockierter Eintrag wird nicht neu bewertet (2207)" },
  // Dieselbe Bauform wie eine Zeile hoeher, und trotzdem eine ANDERE Schublade.
  // Nicht `anzeige`: die Zahl entscheidet hier, OB eine Quittung hinausgeht.
  // Nicht `offen`: gemessen (1583bf/1583bi) oeffnet diese Quittung nichts.
  { datei: "src/app/hooks/use-p2p-handlers.ts", tuer: "rohe Kontakt-Geraeteliste", n: 1, art: "entwurf",
    warum: "onDeviceRoster (1817w): `belegt || getContactDevices(peerId).length > 0` — gelesen wird NUR die ANZAHL, es verlaesst kein Eintrag die Stelle und es entsteht kein Ziel; quittiert wird in den bereits authentifizierten 1:1-Room, dessen Gegenueber aus der Room-ID stammt und nicht aus dieser Liste. Die GUETE der Quittung (`_obAttested` vs `_ob`) entscheidet `belegt`; wegen `||` wird die rohe Liste bei `belegt === true` gar nicht gelesen. Der rohe Zweig entscheidet in genau EINER Lage (`belegt === false`), und dort nur, OB ueberhaupt quittiert wird: roh > 0 → `_ob`, roh = 0 → keine. GEMESSEN (Tester 1583bf, am HEAD nach 1844a wiederholt 1583bi, drei Ausgaenge in je eigenem Prozess, mit Gegenproben): der rohe Zweig OEFFNET BEIM ABSENDER NICHTS — Aufgaben- und Termin-Warteschlange 1/1 unberuehrt, Sende-Historie 2 von 2 bleiben, kein Auftrag (`sendDeviceRoster` steht in `RESEND_WAYS_WITHOUT_ROW`); die Quittungs-Kennungen der Geraete-Liste sind Zufallswerte, die `mintRosterIntro` praegt und die erst nach gelungenem Senden gelten, das Ziel steht in der Sitzungs-Karte. Sein einziger Ertrag ist eine Vorstell-Notiz in der Guete BEHAUPTUNG, und die oeffnet kein Tor (`mayIDeliver` verlangt `attested === true`). Die Notiz REIST: der rohe Zweig schreibt `delivery_intro\\0<peer>` in den Abgleich, also auf alle eigenen Geraete — genau einmal je Ziel, weil `noteIntroduced` bei jedem weiteren Behauptungs-Echo vorher umkehrt. DARUM `entwurf`, und zwar aus dem Grund OHNE GEGENSTAND: die Verengung haette hier keinen Preis, aber auch nichts, was sie schuetzt — gleichgueltig, ob die rohe Liste fremdbefuellbar ist. RESTFLAECHE (**P14**) — was genagelt ist und was nicht: (A) jemand laesst `mayIDeliver` die Behauptung gelten → rot in `tests/delivery-queue.smoke.mjs` `3c`/`3c2`. (B) jemand meldet die Geraete-Liste als Frage-Quelle an (`registerAskSource`) — dann hielte die Behauptungs-Quittung eine erneute Zustellung der Liste zurueck, denn Form-Pruefung (`parseHaveItems`) und Empfaenger-Gedaechtnis (`hasIssuedAck`) lassen die Kennung beide durch. Die SAUBERE Form (die Liste bekommt eine eigene Sende-Zeile) wird rot ueber `RESEND_WAYS_WITHOUT_ROW` (`tests/send-room-ausweis.smoke.mjs` Abschnitt 6). OFFEN bleibt allein die GELIEHENE Sorte: eine Quelle, die die Listen-Kennung unter fremder `kind` meldet (gefahren mit `message`), kommt glatt durch, weil `collectAskItems` nur die Sorte prueft und nie, ob die Kennung zu ihr gehoert — und `mayIDeliver` bleibt dabei die ganze Zeit false. Das ist ein Fehler INNERHALB einer kuenftigen Frage-Quelle, keine Tuer, die heute offensteht; der Satz dazu steht an `collectAskItems`" },
  { datei: "src/app/lib/guardian-relay-crypto.ts", tuer: "rohe Kontakt-Geraeteliste", n: 1, art: "entwurf",
    warum: "guardianRecipients: echte Empfaenger-Liste auf dem Kinderschutz-Meldeweg (R1). GEMESSEN (Tester 1583c/1583h, entschieden 1583e): roh zu lesen ist hier der Entwurf, aus dem Grund GEMESSENER PREIS — die Verengung auf `getAttestedContactDevices` kostet ehrliche Empfaenger: ein ehrliches Zweitgeraet mit stehengebliebener Beglaubigung (1500n-Alltagsfall) faellt heraus, und eine Verwalter-Liste, die die 834o-Kette besteht, aber keinen Herkunfts-Beweis traegt, hat danach NULL belegte Geraete, auch das Verwalter-Handy nicht. Unter den rohen Speicher der Verwalter-Kennung kommt nur, was ueber dessen EIGENE Leitung kam (Weg 1 und 2α landen unter der Kennung des Einwerfers). RESTFLAECHE (**P14**): ein Verwalter MIT VERAENDERTEM CLIENT, der eine Unbeteiligte als eigenes Geraet in seine Liste schreibt — sie liest die Kinderschutz-Meldung laufend im Klartext mit, und das Geraet des Kindes verschluesselt dafuer selbst. Der unveraenderte Client fuehrt nie ein fremdes Geraet ein; der Riegel sitzt im KANAL, nicht in der Liste (`mergeDevice` prueft nur Kennung == Fingerabdruck, keine Konto-Zugehoerigkeit; `registerSyncPot` hat fuer `account_device` keinen `accept`-Haken — wer einen zweiten Weg an diesen Topf legt, hat ein fremdes Geraet in der geteilten Liste, ohne dass unterwegs etwas Nein sagt). Diese Form WAERE durch die Verengung zu (roh 3 / belegt 2) — sie kommt trotzdem nicht, wegen des ehrlichen Verlusts, nicht weil sie wirkungslos waere. Ob sie ohne Verlust tragen kann, faehrt 1583f nach 1622 (Anker-Luecke beim Wiederherstellen: Deckblatt 1628)" },
  { datei: "src/app/lib/presence-watch-list.ts", tuer: "rohe Kontakt-Geraeteliste", n: 1, art: "entwurf",
    warum: "watchIds an den SERVER (Presence) — Nachschlag beim EIGENEN Server, keine Nutzlast an einen Dritten. GEMESSEN (1583c, entschieden 1583e): roh zu lesen ist der Entwurf, aus demselben Grund wie bei `guardianRecipients` — die Verengung kostet ehrliche Verwalter-Geraete (dieselbe Liste, derselbe 1500n-Fall). RESTFLAECHE (**P14**): traegt ein Verwalter mit veraendertem Client eine Unbeteiligte als eigenes Geraet ein, meldet das Kind sie beim Server an — eine falsche Verknuepfung im Blick des Servers („dieses Kind beobachtet diese Person“) plus deren live-Identitaets-Schluessel zurueck ans Kind; `presenceWatchers` liegt nur im Arbeitsspeicher je Verbindung (S2 unberuehrt). Mit 1377f aus `use-inbox-listener.ts` hierher gezogen (EINE Liste fuer `auth` und `update_presence`, Regel 5); seitdem beantwortet der Server die Frage nur noch fuer ein Ziel, zu dem er einen Grund kennt" },
  // 1843s: der Empfangs-Weg der Nachfolge-Ketten. Er fragt die rohe Liste nur,
  // OB eine Gegenstelle eine Beziehung ist, damit ein Fremder unter seiner
  // Leitung nichts ablegt. Es entsteht kein Ziel und kein Beleg: abgelegt wird
  // ein Nachfolge-SCHLUSS, der nur schließen kann (Card 4.118), und nur im
  // eigenen Teil DIESER Gegenstelle. Eine untergeschobene Liste lässt also
  // höchstens eine weitere Gegenstelle ihre EIGENEN Schlüssel ablösen.
  { datei: "src/app/lib/p2p-manager.ts", tuer: "rohe Kontakt-Geraeteliste", n: 1, art: "zuordnung",
    warum: "onDeviceRoster (1843s): findContactByDevice(peer) entscheidet nur, ob die Nachfolge-Kette dieser Leitung unter ihr abgelegt wird — kein Ziel, keine Berechtigung; ein abgelegter Nachfolge-Schluss kann nur ablösen oder mehrdeutig machen (4.118)" },
  { datei: "src/app/lib/p2p-manager.ts", tuer: "alle rohen Kontakt-Listen", n: 1, art: "zuordnung",
    warum: "dieselbe Stelle, derselbe Grund — der dynamische Import des Moduls wird vom Riegel für beide Türen gezählt" },
  { datei: "src/app/lib/person-identity.ts", tuer: "alle rohen Kontakt-Listen", n: 1, art: "zuordnung",
    warum: "der Index-Bauer selbst — hier WIRD die Trennung roh/belegt getroffen, er muss beides sehen" },
  { datei: "src/app/lib/device-directory.ts", tuer: "alle rohen Kontakt-Listen", n: 1, art: "anzeige",
    warum: "Geraete-Steckbrief (Name, Art, Version) fuer die Anzeige — ein falscher Steckbrief ist aergerlich, nicht gefaehrlich" },
  { datei: "src/app/lib/contact-tombstone-prune.ts", tuer: "alle rohen Kontakt-Listen", n: 1, art: "nachschlag",
    warum: "sammelt Kandidaten fuers LOKALE Aufraeumen und fragt JEDEN einzeln beim eigenen Server nach (`isDeletedAccount` → `GET /whoami/<id>`). „HINAUS GEHT NICHTS“ STAND HIER BIS 1650 UND WAR FALSCH — gemessen mit mitschreibendem Draht (Tester, 1650): nach der Behauptung eines Dritten ist die EINZIGE verbleibende Anfrage die fuer die behauptete FREMDE Kennung (der echte Kontakt faellt heraus, er wurde gerade gesehen). Es geht also sehr wohl etwas hinaus, nur an den EIGENEN Server und ohne Nutzlast. Dieselbe Klasse wie `presence-watch-list.ts | watchIds`; entschieden (CEO 1650c): kein Sonderfall, NICHTS wird umgestellt. Die Klasse ist in 1583 gemessen (1583c): was sie einem Einwerfer bringt, ist eine falsche Verknuepfung im Blick des EIGENEN Servers, kein Zugang" },
  { datei: "src/app/App.tsx", tuer: "weiter Satz (resolveAllKnownRooms)", n: 2, art: "aufraeumen",
    warum: "Outbox-Aufraeumen (Text-Korrektur + Loeschen): einen Raum zu viel zu raeumen ist folgenlos, einen zu wenig nicht (S15)" },
  { datei: "src/app/lib/guardian-relay-outbox.ts", tuer: "Verwalter-Empfaenger (guardianRecipients)", n: 3, art: "entwurf",
    warum: "der einzige Bezieher der Empfaenger-Liste; sie wird NICHT verengt (entschieden 1583e, Grund und Restflaeche am Eintrag `guardian-relay-crypto.ts` oben) — hier ist sie nur nicht mehr unsichtbar. Die ZWEITE Stelle (1824) ist `handleGuardianRelayAck`: dort wird nichts versiegelt und nichts gesendet, die Liste liefert nur den verankerten Schluessel, gegen den die Quittung eines Verwalter-Geraets geprueft wird, und die Geraete, die fuer das Raeumen quittiert haben muessen. DIE DRITTE KAM MIT 1885 DAZU: `enqueueSealedGuardianRelay` versiegelt die Fremd-Anfrage schon beim EINREIHEN, weil auf dem Kind-Geraet kein lesbarer Fremd-Klartext warten darf (302) — es ist derselbe Griff und dieselbe Klasse wie im Sende-Lauf, nur frueher, und die versiegelte Empfaenger-Menge friert damit ein (`sealedFor`). Eine verengte Liste traefe alle drei Stellen gleich, und diese dritte zusaetzlich rueckwirkend: was einmal versiegelt ist, wird nicht neu versiegelt. Der Riegel zaehlt hier RICHTIG mit — eine vierte Stelle in dieser Datei wird wieder rot" },
  // Die drei Bezieher der getilgten Kennungen (1589). Gemeinsam ist ihnen, dass
  // die Kennungen NUR EINWAERTS gehen: es wird etwas abgebaut, nichts adressiert.
  { datei: "src/app/App.tsx", tuer: "getilgte Geraete-Kennungen (purgePersonLocally)", n: 1, art: "aufraeumen",
    warum: "purgeContactEverywhere: nimmt die Rueckgabe fuer das, was nur der Aufrufer kann — offene Raeume trennen (`manager.disconnect`) und den React-Stand auffrischen. Beides baut ab; es wird keine Nutzlast adressiert. Ein zu weiter Satz trennt hier einen Raum zu viel — folgenlos, ein zu enger liesse eine offene Verbindung zu einem gerade geloeschten Kontakt stehen" },
  { datei: "src/app/hooks/use-child-actions.ts", tuer: "getilgte Geraete-Kennungen (purgePersonLocally)", n: 1, art: "aufraeumen",
    warum: "der Server-Push `child_unlinked` raeumt das entfernte Kind restlos; die Rueckgabe wird gar nicht entgegengenommen, es geht nichts weiter" },
  { datei: "src/app/components/settings/FamilyTab.tsx", tuer: "getilgte Geraete-Kennungen (purgePersonLocally)", n: 1, art: "aufraeumen",
    warum: "der Knopf „Kind entfernen“ im Familien-Tab; die Rueckgabe wird ebenfalls nicht entgegengenommen — die Geraete-Kennungen der Gruppe gehen HINEIN (`zusaetzlicheIds`), keine kommt heraus" },
];

function alleQuellen(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...alleQuellen(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
const quellen = alleQuellen(SRC);
// Gegenprobe zuerst: findet der Scan ueberhaupt Dateien? Ein leerer Baum meldet
// sonst dasselbe Gruen wie ein sauberer.
warnPoint(quellen.length > 100, `Gegenprobe: der Scan sieht den Baum (${quellen.length} Quelldateien)`);

// ── Wie eine Tuer gefunden wird — und warum NICHT am Aufruf-Text ──────────
// Die Namens-Tueren wurden bis 1561aj als `/getContactDevices\s*\(/` gesucht.
// Damit hing die Erhebung an der SCHREIBWEISE der Aufruf-Stelle — genau das,
// was beim Export-Inventar (6b) schon einmal abgeschafft werden musste.
// Gemessen (CEO, 1561aj; von mir nachgestellt): `import { getContactDevices as
// lookup }` und ein Aufruf `lookup(id)` blieben UNSICHTBAR, ebenso eine
// Zwischendatei `export { getContactDevices as lookup } from …` und deren
// Aufrufer. Sichtbar waren nur der direkte Import und der Namensraum-Import.
//
// Und es ist Hausbrauch: 16 aliasierte Importe aus `app/lib` in `src/`, unter
// anderem `App.tsx:225` — dort wird heute schon eine FAN-OUT-Funktion beim
// Import umbenannt (`sendGroupEventToMembers as fanoutToMembers`).
//
// Ein sechstes Muster waere derselbe Fehler ein drittes Mal gewesen. Gesucht
// wird darum nicht mehr der Aufruf, sondern der WEG: welche Datei bekommt eine
// rohe Tuer ueberhaupt in die Hand? Das steht in den Import-Anweisungen, und
// die kann man nicht weglassen — ein Modul kommt in ESM nur so herein. Wie die
// Bindung danach heisst, ist gleichgueltig.
//
// Zwei Tueren bleiben Text-Muster, und das ist kein Rest: `provenOnly: false`
// ist ein Argument-WERT und der rohe Speicher-Schluessel eine Zeichenkette —
// beide lassen sich nicht umbenennen, weil sie keinen Namen haben, den ein
// Import binden koennte.
const quellenSet = new Set(quellen.map((p) => relative(REPO, p)));

/** `@/app/lib/x` bzw. `./x` → Pfad im Baum, oder null (fremdes Paket). */
function aufloesen(vonRel, spec) {
  let basis;
  if (spec.startsWith("@/")) basis = join("src", spec.slice(2));
  else if (spec.startsWith(".")) basis = join(dirname(vonRel), spec);
  else return null;
  for (const k of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    if (quellenSet.has(basis + k)) return basis + k;
  }
  return null;
}

// DIE IMPORTE LIEST DER UEBERSETZER, NICHT MEHR EIN MUSTER (1561al).
// Erst waren es Aufruf-Muster, dann handgeschriebene Import-Muster. Beide Male
// war die Aufzaehlung so vollstaendig wie der Tag, an dem sie entstand, und
// beide Male hat der naechste Leser in Minuten die naechste Schreibweise
// gefunden — zuletzt `import Helper, { getContactDevices } from …`, die
// gemischte Form (CEO, 1561al; von mir nachgestellt: der Riegel blieb GRUEN,
// an der Tuer selbst UND beim Aufrufer einer Zwischendatei).
//
// Ein drittes Muster waere derselbe Fehler ein drittes Mal. TypeScript zerlegt
// dieser Riegel darum nicht mehr selbst: `ts.createSourceFile` ist der PARSER,
// den dieser Baum ohnehin benutzt — `typescript` steht seit jeher als
// Abhaengigkeit da (devDependency, hier 6.0.3), es kommt also keine neue dazu
// (**P2**). Was der Parser als Import sieht, ist per Definition ein Import;
// eine Schreibweise, die er nicht kennt, gibt es nicht.
const ts = (await import("typescript")).default ?? (await import("typescript"));

/** Die geparsten Baeume, damit Abschnitt 6c nicht ein zweites Mal parsen muss. */
const baeume = new Map();

/** Alle Modul-Bezuege einer Datei, so wie der Uebersetzer sie sieht. */
function bezuege(rel, text) {
  const eintrag = { namen: [], ns: [], stern: [], dyn: [], vorgabe: [], lokalAus: [] };
  const sf = ts.createSourceFile(
    rel, text, ts.ScriptTarget.Latest, false,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const spec = (n) => (n && ts.isStringLiteral(n) ? aufloesen(rel, n.text) : null);

  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const ziel = spec(st.moduleSpecifier);
      const ic = st.importClause;
      if (!ziel || !ic || ic.isTypeOnly) continue;   // Typen tragen keine Daten
      if (ic.name) eintrag.vorgabe.push({ lokal: ic.name.text, ziel });
      const nb = ic.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) eintrag.ns.push({ lokal: nb.name.text, ziel });
      else if (nb && ts.isNamedImports(nb)) {
        const teile = nb.elements.filter((e) => !e.isTypeOnly)
          .map((e) => ({ von: (e.propertyName ?? e.name).text, als: e.name.text }));
        if (teile.length) eintrag.namen.push({ art: "import", ziel, teile });
      }
      continue;
    }
    // WEITERREICHUNG OHNE `from` — beim Bauen selbst gefunden (1561al):
    // `import { getContactDevices } from …; export { getContactDevices as
    // lookup };` gibt die Tuer genauso weiter wie ein Reexport mit
    // Spezifizierer. Gemessen: die Zwischendatei fiel, ihr AUFRUFER nicht —
    // also genau die Waesche, die eine Kette wertlos macht. Dasselbe gilt fuer
    // `export default lookup` und `export const y = lookup`.
    if (ts.isExportDeclaration(st) && !st.moduleSpecifier && !st.isTypeOnly
        && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const e of st.exportClause.elements) {
        if (!e.isTypeOnly) eintrag.lokalAus.push({ von: (e.propertyName ?? e.name).text, als: e.name.text });
      }
      continue;
    }
    if (ts.isExportAssignment(st) && !st.isExportEquals && ts.isIdentifier(st.expression)) {
      eintrag.lokalAus.push({ von: st.expression.text, als: "default" });
      continue;
    }
    if (ts.isVariableStatement(st) && st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer && ts.isIdentifier(d.initializer)) {
          eintrag.lokalAus.push({ von: d.initializer.text, als: d.name.text });
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(st) && st.moduleSpecifier && !st.isTypeOnly) {
      const ziel = spec(st.moduleSpecifier);
      if (!ziel) continue;
      const nb = st.exportClause;
      if (!nb) eintrag.stern.push(ziel);             // export * from "…"
      else if (ts.isNamedExports(nb)) {
        const teile = nb.elements.filter((e) => !e.isTypeOnly)
          .map((e) => ({ von: (e.propertyName ?? e.name).text, als: e.name.text }));
        if (teile.length) eintrag.namen.push({ art: "export", ziel, teile });
      }
    }
  }

  // Dynamische Importe stehen irgendwo im Rumpf, nicht nur ganz oben — darum
  // der ganze Baum. Was ein BERECHNETER Pfad laedt, weiss niemand statisch;
  // das steht als Restflaeche im Kopf.
  // WAS ein dynamischer Import wirklich entnimmt, statt ihm den ganzen
  // Namensraum zuzuschreiben (1561aq): `import("…").then(({ x }) => …)` und
  // `const { x } = await import("…")` nennen die Namen im Quelltext. Erst wenn
  // sich das nicht ablesen laesst, gilt der ganze Namensraum — dann ist streng
  // richtig, denn ein dynamischer Import gibt ihn wirklich her.
  const istImport = (n) => ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword;
  // Ein schon eingeordneter Import darf beim Abstieg nicht ein zweites Mal als
  // „Entnahme unklar" gezaehlt werden — sonst hebt der strenge Zweig die
  // gelesene Entnahme wieder auf. Genau das ist beim Bauen passiert.
  const erledigt = new Set();
  const namenAus = (bind) => {
    if (!bind || !ts.isObjectBindingPattern(bind)) return null;
    return bind.elements.map((e) => ((e.propertyName ?? e.name)).text).filter(Boolean);
  };
  const geh = (n) => {
    // `import("…").then(({ a, b }) => …)`
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)
        && n.expression.name.text === "then" && istImport(n.expression.expression)) {
      const ziel = spec(n.expression.expression.arguments[0]);
      const cb = n.arguments[0];
      const teile = cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))
        ? namenAus(cb.parameters[0]?.name) : null;
      if (ziel) eintrag.dyn.push({ ziel, teile });
      erledigt.add(n.expression.expression);
      ts.forEachChild(n, geh);
      return;
    }
    // `const { a } = await import("…")`  bzw.  `const ns = await import("…")`
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const roh = ts.isAwaitExpression(n.initializer) ? n.initializer.expression : n.initializer;
      if (istImport(roh)) {
        const ziel = spec(roh.arguments[0]);
        if (ziel) eintrag.dyn.push({ ziel, teile: namenAus(n.name) });
        erledigt.add(roh);
        ts.forEachChild(n, geh);
        return;
      }
    }
    if (istImport(n) && !erledigt.has(n)) {
      const ziel = spec(n.arguments[0]);
      if (ziel) eintrag.dyn.push({ ziel, teile: null });   // Entnahme unklar → streng
    }
    ts.forEachChild(n, geh);
  };
  ts.forEachChild(sf, geh);
  baeume.set(rel, sf);
  return eintrag;
}

// Anweisungen je Datei einsammeln (einmal lesen, mehrfach fragen).
const texte = new Map();
const anweisungen = new Map();
for (const pfad of quellen) {
  const rel = relative(REPO, pfad);
  const text = readFileSync(pfad, "utf8");
  texte.set(rel, text);
  const eintrag = bezuege(rel, text);
  anweisungen.set(rel, eintrag);
}

// FIXPUNKT: welche (Datei, Exportname) reichen eine rohe Tuer weiter? Start ist
// die Heimat selbst; jede Weiterreichung erbt — unter beliebigem neuen Namen.
const traegt = new Map();   // "datei|exportname" → Tuer-Name
for (const t of TUEREN) if (t.export) traegt.set(`${t.modul}|${t.export}`, t.name);
for (let runde = 0; runde < 12; runde++) {
  let neu = false;
  for (const [rel, a] of anweisungen) {
    for (const g of a.namen) {
      if (g.art !== "export") continue;                 // nur Weiterreichungen
      for (const teil of g.teile) {
        const tuer = traegt.get(`${g.ziel}|${teil.von}`);
        if (tuer && !traegt.has(`${rel}|${teil.als}`)) { traegt.set(`${rel}|${teil.als}`, tuer); neu = true; }
      }
    }
    for (const ziel of a.stern) {
      for (const [k, tuer] of [...traegt]) {
        const [d, name] = k.split("|");
        if (d === ziel && !traegt.has(`${rel}|${name}`)) { traegt.set(`${rel}|${name}`, tuer); neu = true; }
      }
    }
    // Was diese Datei selbst an Tueren in der Hand haelt — daraus kann sie
    // ohne `from` weiterreichen.
    const lokal = new Map();
    for (const g of a.namen) {
      if (g.art !== "import") continue;
      for (const teil of g.teile) { const t = traegt.get(`${g.ziel}|${teil.von}`); if (t) lokal.set(teil.als, t); }
    }
    for (const g of a.vorgabe) { const t = traegt.get(`${g.ziel}|default`); if (t) lokal.set(g.lokal, t); }
    for (const re of a.lokalAus) {
      const t = lokal.get(re.von);
      if (t && !traegt.has(`${rel}|${re.als}`)) { traegt.set(`${rel}|${re.als}`, t); neu = true; }
    }
  }
  if (!neu) break;
}

const gefunden = new Map();   // "datei|tuer" → Anzahl
const merke = (rel, tuer, n) => {
  if (n <= 0) return;
  const k = `${rel}|${tuer}`;
  gefunden.set(k, (gefunden.get(k) ?? 0) + n);
};

for (const pfad of quellen) {
  const rel = relative(REPO, pfad);
  const text = texte.get(rel);
  // Der Rumpf ohne die `… from "…"`-Zeilen: dort steht der Import-Name selbst
  // und wuerde jede Zaehlung um eins verfaelschen.
  // Und ohne Kommentarzeilen: ein `{@link resolveAllKnownRooms}` in einem
  // Doku-Block ist keine Benutzung. Zaehlte er mit, wuerde der Riegel bei jedem
  // neuen Kommentar falsch rot — und ein Riegel, der falsch rot wird, wird
  // irgendwann weggeklickt statt gelesen.
  const rumpf = text
    .replace(/(?:^|\n)\s*(?:import|export)[^;\n]*?from\s*["'][^"']+["'];?/g, "\n")
    .split("\n")
    .filter((z) => !/^\s*(?:\/\/|\*|\/\*)/.test(z))
    .join("\n");
  const a = anweisungen.get(rel);

  // 1) Text-Tueren (Wert bzw. Zeichenkette — kein Name, also nichts zu aliasen)
  for (const tuer of TUEREN) {
    if (!tuer.muster || rel === tuer.heimat) continue;
    merke(rel, tuer.name, (text.match(tuer.muster) ?? []).length);
  }

  // 2) Namens-Tueren ueber den Weg, nicht ueber den Aufruf
  for (const g of a.namen) {
    for (const teil of g.teile) {
      const tuer = traegt.get(`${g.ziel}|${teil.von}`);
      if (!tuer || rel === TUEREN.find((t) => t.name === tuer).modul) continue;
      if (g.art === "export") {
        // Eine Weiterreichung ist selbst eine Benutzung: sie gibt die rohe
        // Sache weiter, und beim Aufrufer steht danach weder Name noch Heimat.
        merke(rel, tuer, 1);
      } else {
        const n = (rumpf.match(new RegExp(`\\b${teil.als}\\b`, "g")) ?? []).length;
        merke(rel, tuer, Math.max(n, 1));
      }
    }
  }
  for (const g of a.vorgabe) {
    const tuer = traegt.get(`${g.ziel}|default`);
    if (!tuer || rel === TUEREN.find((t) => t.name === tuer).modul) continue;
    const n = (rumpf.match(new RegExp(`\\b${g.lokal}\\b`, "g")) ?? []).length;
    merke(rel, tuer, Math.max(n, 1));
  }
  for (const g of a.ns) {
    for (const [k, tuer] of traegt) {
      const [d, name] = k.split("|");
      if (d !== g.ziel) continue;
      if (rel === TUEREN.find((t) => t.name === tuer).modul) continue;
      merke(rel, tuer, (rumpf.match(new RegExp(`\\b${g.lokal}\\.${name}\\b`, "g")) ?? []).length);
    }
  }
  for (const ziel of a.stern) {
    for (const [k, tuer] of traegt) {
      if (k.split("|")[0] === ziel && rel !== TUEREN.find((t) => t.name === tuer).modul) merke(rel, tuer, 1);
    }
  }
  for (const g of a.dyn) {
    for (const [k, tuer] of traegt) {
      const [d, name] = k.split("|");
      if (d !== g.ziel || rel === TUEREN.find((t) => t.name === tuer).modul) continue;
      if (g.teile && !g.teile.includes(name)) continue;    // nachweislich nicht entnommen
      merke(rel, tuer, 1);
    }
  }
}

// Gegenprobe zwei: findet der Scan die Tueren ueberhaupt? Ein Muster, das nicht
// mehr passt, meldet "0 Treffer" und sieht aus wie ein sauberer Baum.
warnPoint(gefunden.size > 0, `Gegenprobe: der Scan findet Tueren (${gefunden.size} Stellen)`);

const unbekannt = [];
for (const [schluessel, n] of gefunden) {
  const eintrag = ERLAUBT.find((e) => `${e.datei}|${e.tuer}` === schluessel);
  if (!eintrag) unbekannt.push(`${schluessel} (${n}×)`);
  else if (eintrag.n !== n) unbekannt.push(`${schluessel}: ${n}× statt ${eintrag.n}× — neue Stelle in gelisteter Datei?`);
}
warnPoint(unbekannt.length === 0,
   `keine unbenannte Tuer zum Behauptbaren${unbekannt.length ? ":\n     " + unbekannt.join("\n     ") : ""}`);

const verwaist = ERLAUBT.filter((e) => !gefunden.has(`${e.datei}|${e.tuer}`))
  .map((e) => `${e.datei}|${e.tuer}`);
warnPoint(verwaist.length === 0,
   `keine verwaiste Erlaubnis (eine ohne Treffer haelt nichts)${verwaist.length ? ": " + verwaist.join(", ") : ""}`);

// ── 6b. Das INVENTAR der Heimat-Datei ──────────────────────────────────────
// Warum das hier steht und nicht noch ein Muster: die vierte Tuer (1561aa) war
// nicht deshalb offen, weil jemand schlampig war, sondern weil der Riegel die
// Zugaenge EINZELN aufzaehlte. Eine Aufzaehlung ist immer so vollstaendig wie
// der Tag, an dem sie geschrieben wurde — die fuenfte schreibt jemand naechste
// Woche, und sie waere wieder unsichtbar (**A20**).
//
// Darum wird hier nicht der naechste Zugang geraten, sondern das INVENTAR
// festgenagelt: jeder Export der Heimat-Datei ist eingeordnet. Wer einen neuen
// anlegt, wird rot und muss ihn einordnen; wer ihn `roh` nennt, braucht dafuer
// eine Tuer in TUEREN, und die braucht ihre erlaubten Aufrufer. Aus „an den
// Riegel denken" wird damit „am Riegel vorbeikommen".
const INVENTAR = [
  { name: "getContactDevices", art: "roh", tuer: "rohe Kontakt-Geraeteliste" },
  { name: "getAllContactRosters", art: "roh", tuer: "alle rohen Kontakt-Listen" },
  { name: "getAttestedContactDevices", art: "belegt" },
  // 1606m: Der Schluss („welche Geraete belegt diese Liste") steht nicht mehr auf
  // der Platte, sondern entsteht fluechtig aus der Pruefung des abgelegten
  // BELEGS. Die zwei Neuen gehoeren zu diesem Topf und geben nichts Behauptbares
  // heraus: die eine RECHNET (sie ist der einzige Weg, den Topf zu fuellen), die
  // andere leert ihn.
  { name: "verifyStoredAttestations", art: "belegt" },
  // 4455b: der Schluss dieser Sitzung als Kopie — die Eingabe, aus der der
  // Kern im Geraete-Verzeichnis liest, was eine Liste BELEGT. Behauptetes
  // kommt nicht heraus; gefuellt wird der Topf weiter nur durch die Pruefung.
  { name: "provenAttestedIds", art: "belegt" },
  { name: "clearProvenAttestations", art: "schreibt" },
  // Weder Liste noch neutral: sie gibt eine ZUORDNUNG heraus, die aus
  // Behauptetem folgt (ein fremdes Geraet wird dem Behauptenden zugeschlagen —
  // gemessen 1561aa). Ihre Aufrufer sind einwaerts oder Anzeige, kein Fan-out;
  // einwaerts ist die Frage von 1500 (**S17**), nicht die von hier (**S13**).
  // Wer sie an einer SENDE-Stelle benutzt, macht eine neue Frage auf.
  //
  // EINER IST 1650 WEGGEFALLEN, und es war der schwerste: `isUnknownSender`
  // (`menschen-unknown.ts`) entschied damit, ob ein eingehender Anruf
  // durchkommt — die Behauptung eines Dritten machte einen Unbeteiligten zum
  // „bekannten Absender" (gemessen 1652c). Diese Zeile fragt jetzt die
  // Empfaenger-Tuer; Abschnitt 10 misst es. Hier steht bewusst keine ANZAHL
  // mehr: eine Zahl in einem Kommentar wird von allein falsch, und nichts
  // erzwingt sie.
  { name: "findContactByDevice", art: "zuordnung" },
  // 1650: die ANKER der Alt-Eintraege (vor 1606m: alter Schluss, kein
  // Beweismaterial). Sie gibt die SCHLUESSEL des eigenen Speichers heraus, also
  // genau die Kennungen, unter denen die eigenen Kontakte ohnehin stehen — keine
  // gelistete, behauptbare Geraete-Kennung tritt heraus. Ihr einziger Aufrufer
  // zieht damit einmal je Sitzung die Leitung zum Anker hoch, damit dessen Liste
  // samt Beleg neu ankommt (**S15**). Wer sie an einer SENDE-Stelle benutzt,
  // macht eine neue Frage auf — Anker sind zwar keine Behauptung, aber „an wen
  // geht das hier" beantwortet die Empfaenger-Tuer, nicht diese Zeile.
  { name: "legacyRosterAnchors", art: "zuordnung" },
  // 1606: SCHREIBEND, nicht neutral — und die Korrektur einer Beschriftung, die
  // zu viel versprach. `neutral` hiess hier immer nur „gibt nichts Behauptbares
  // HERAUS"; der naechste Leser durfte es als „harmlos" lesen. Genau das war es
  // nicht: `saveContactRoster` nahm bis 1606 die belegten Kennungen als
  // Parameter entgegen und glaubte sie. Ein Aufruf mit frei erfundener
  // Beglaubigung — ohne eine einzige Unterschrift — stellte einen Fremden in die
  // Klingel- und Abbruch-Ziele, und `isSenderAccountProven` sagte ja. Dieser
  // Riegel blieb dabei gruen, und das war richtig: er bewacht die LESE-Seite.
  // Die Schreib-Seite hielt ein eigener Smoke (im Schnitt 2870a69d geloescht).
  { name: "saveContactRoster", art: "schreibt" },
  { name: "removeContactRoster", art: "schreibt" },
  // 3977: streicht nur Steckbriefe (Name, Art, Version) aus gespeicherten
  // Listen; Kennungen, Schlüssel und Beleg bleiben, keine Kennung tritt heraus.
  { name: "dropContactProfiles", art: "schreibt" },
  // 2952: nur der NAME eines Ereignisses. Was es meldet, kommt aus dem
  // Beweis-Topf (`noteProven`, nur belegte Kennungen), und sein Hoerer
  // (`pairRoomsForProvenDevices`) liest den Beleg vor dem Raum-Beitritt noch
  // einmal selbst nach — das Ereignis traegt keine Erlaubnis.
  { name: "CONTACT_DEVICES_PROVEN_EVENT", art: "neutral" },
];

// DIE EXPORTE KOMMEN AUS DER LAUFZEIT, NICHT AUS EINEM MUSTER (1561ag).
// Erst hing die Erhebung an `^export function` — und war damit blind fuer
// `export const rawDevicesOf = (id) => …`. Gemessen vom Tester: derselbe Zugang,
// nur anders geschrieben, blieb GRUEN; und es ist die zweite Hausschreibweise,
// nicht eine Ausrede (32 so geschriebene Funktionen in `src/`,
// `space-anchor-failure.ts` schreibt seine ganze Schnittstelle so).
//
// Ein weiteres Muster waere derselbe Fehler eine Ebene tiefer gewesen: eine
// Aufzaehlung, so vollstaendig wie der Tag, an dem sie entstand. Der
// Modul-Namensraum kennt dagegen ueberhaupt keine Schreibweisen — `function`,
// `const`, `class`, `default`, weitergereichte Exporte, alles steht darin unter
// seinem Namen. Was er NICHT sieht, sind reine TYP-Exporte; die verschwinden
// beim Uebersetzen und koennen keine Daten herausgeben.
const exporte = Object.keys(heimatNs);
// Gegenprobe: sieht die Erhebung ueberhaupt etwas? Ein leerer Namensraum saehe
// aus wie „nichts Neues".
ok(exporte.length > 0, `Gegenprobe: die Laufzeit sieht die Exporte der Heimat-Datei (${exporte.length})`);

const eingeordnet = new Set(INVENTAR.map((e) => e.name));
const neueExporte = exporte.filter((n) => !eingeordnet.has(n));
ok(neueExporte.length === 0,
   `jeder Export der Heimat-Datei ist eingeordnet${neueExporte.length ? ": " + neueExporte.join(", ") + " — roh, belegt, zuordnung oder neutral? Ein 'roh' braucht eine Tuer in TUEREN." : ""}`);

const verschwunden = INVENTAR.filter((e) => !exporte.includes(e.name)).map((e) => e.name);
ok(verschwunden.length === 0,
   `kein Inventar-Eintrag ohne Export (einer ohne Treffer haelt nichts)${verschwunden.length ? ": " + verschwunden.join(", ") : ""}`);

const ohneTuer = INVENTAR.filter((e) => e.art === "roh" && !TUEREN.some((t) => t.name === e.tuer)).map((e) => e.name);
ok(ohneTuer.length === 0,
   `jeder ROHE Zugang hat seine Tuer${ohneTuer.length ? ": " + ohneTuer.join(", ") + " fehlt in TUEREN" : ""}`);

// ── 6c. Die ERLAUBNIS-GRENZE ───────────────────────────────────────────────
// Der Riegel folgt Namen. Wo eine Datei, die eine Tuer erreicht, die Sache in
// einen NEUEN Namen umpackt, endet er — und alles hinter dem neuen Namen ist
// unsichtbar. Befund des Testers (1561ap), vom CEO im Baum belegt (1561aq):
// `allowedCallRooms` (`native-call-gate.ts`) laeuft ueber ALLE Kontakte, ruft
// je Kontakt den weiten Satz und gibt die Raum-Kennungen ROH heraus. Ihre zwei
// Aufrufer standen in keiner Liste — ohne jede Mutation, heute, zweimal.
//
// Der Riegel fing dabei nie nichts: die erlaubte Datei selbst ist immer
// sichtbar. Unsichtbar wird alles DAHINTER, sobald jemand sie begruendet — und
// das begruenden ist genau der Ablauf, den dieser Riegel vorschreibt. Es ist
// also seine eigene Mechanik, die die Waesche moeglich macht.
//
// Antwort: dasselbe Inventar wie in 6b, nur nicht mehr auf die Heimat-Datei
// beschraenkt, sondern an der Grenze der Erlaubnis. Wer eine Tuer erreicht und
// selbst etwas exportiert, ordnet diesen Export ein — `durchreichend` (dann ist
// er selbst eine Tuer und seine Aufrufer werden gezaehlt) oder `endet-hier`.
// Ein neuer solcher Export wird rot, bis ihn jemand einordnet.
//
// JE EXPORT, NICHT JE DATEI — gemessen, nicht gewaehlt: `call-targets.ts`
// exportiert beides, `resolveAllKnownRooms` reicht durch und `resolveCallTargets`
// verengt. Eine Ansteckung ueber die ganze Datei machte 7 Importeure rot, die
// meisten davon nehmen nur die enge Fassung — ein Riegel, der so oft falsch rot
// ist, wird weggeklickt.
console.log("\n── 6c. Erlaubnis-Grenze: umgepackte Tueren ──");

// EIN EXPORT, DER EINE TUER BERUEHRT, HAT ZWEI ERLAUBTE ZUSTAENDE: er ist
// SELBST eine Tuer (steht in TUEREN, dann werden seine Aufrufer gezaehlt) —
// oder er steht hier mit einem Satz, warum bei ihm nichts durchgeht. Ein
// dritter Zustand ist der Fehler, den 1561ap gefunden hat.
const GRENZE = [
  // DIE BEGRUENDUNG HIER HAT BIS 1561as ZU VIEL BEHAUPTET (CEO-Befund). Sie
  // lautete: „ein Aufrufer kann den rohen Satz nicht bekommen, ohne
  // `provenOnly: false` hinzuschreiben". Widerlegt von jedem Aufrufer von
  // `loadMenschenEntries`: dort steht das Argument in einer PRIVATEN Funktion
  // (`collapsePersons`), der Aufrufer schreibt gar nichts hin. Der Satz war
  // also nicht bloss zu breit, er nannte ausgerechnet die Zusage, um die es
  // geht — und ein Riegel, der eine Zusage NENNT, ist kein Beleg fuer sie.
  //
  // Was jetzt wirklich gilt: der Wert `provenOnly: false` ist der ANFANG des
  // Besitzes (Abschnitt 6c saet ihn bei der Deklaration, in deren Text er
  // steht), und von dort laeuft dieselbe Fortpflanzung wie bei einer
  // Modul-Tuer. Ein Aufrufer kann den rohen Satz also sehr wohl bekommen, ohne
  // ihn hinzuschreiben — nur muss die Datei, die ihn hinschreibt, ihre Exporte
  // dann EINORDNEN. Genau das leisten die vier Eintraege unten.
  { datei: "src/app/lib/person-identity.ts", exp: "buildPersonIndex", art: "wert-tuer",
    warum: "reicht sehr wohl durch — aber das Durchreichen haengt am ARGUMENT-Wert (`provenOnly`), und dieser Wert wird selbst als Muster-Tuer gezaehlt: wer ihn hinschreibt, wird ab dieser Deklaration Tuer-Besitzer und muss seine Exporte einordnen" },
  { datei: "src/app/lib/device-directory.ts", exp: "getDeviceProfile", art: "endet-hier",
    warum: "nimmt eine Geraete-ID und gibt einen STECKBRIEF zurueck (Name, Art, Version) — nie eine Kennung, also ist daraus keine Auffaecherung baubar" },
  { datei: "src/app/lib/contact-tombstone-prune.ts", exp: "pruneTombstonedKnownDevices", art: "nachschlag",
    warum: "gibt `boolean` zurueck — und GENAU DARUM sagte dieser Eintrag nichts ueber die Wirkung: die Rueckgabe-Art ist die falsche Ebene. Bis 1650 stand hier „die gesammelten Kandidaten bleiben in der Funktion“; gemessen (Tester, 1650) fragt sie JEDEN Kandidaten einzeln beim eigenen Server nach (`GET /whoami/<id>`), und nach der Behauptung eines Dritten ist die einzige verbleibende Anfrage die fuer die FREMDE Kennung. Dieselbe Klasse wie `watchIds` — Nachschlag beim EIGENEN Server, keine Nutzlast an einen Dritten; entschieden 1650c, nichts umzustellen; die Klasse ist in 1583 gemessen (1583c)" },
  { datei: "src/app/App.tsx", exp: "App", art: "endet-hier",
    warum: "die Wurzel-Komponente gibt JSX zurueck, keine Kennungen" },
  // Diese fuenf erreichen die Tuer erst ueber eine PRIVATE Hilfsfunktion —
  // gefunden erst, als die Fortpflanzung innerhalb der Datei dazukam.
  { datei: "src/app/lib/device-directory.ts", exp: "buildDeviceCards", art: "endet-hier",
    warum: "nimmt die Kennungen als Argument und gibt Anzeige-Karten zurueck — es kommt keine Kennung heraus, die nicht hineingegeben wurde" },
  { datei: "src/app/lib/guardian-relay-outbox.ts", exp: "noteGuardianPresence", art: "endet-hier",
    warum: "gibt `void` zurueck; die Anwesenheits-Notiz bleibt lokal" },
  { datei: "src/app/lib/guardian-relay-outbox.ts", exp: "flushGuardianRelayOutbox", art: "endet-hier",
    warum: "gibt `void` zurueck — der Aufrufer bekommt nichts in die Hand; FUER WEN die Outbox versiegelt und sendet, steht am `entwurf`-Eintrag `guardian-relay-crypto.ts` (1583)" },
  { datei: "src/app/lib/guardian-relay-outbox.ts", exp: "noteGuardianReturned", art: "endet-hier",
    warum: "gibt `void` zurueck und stoesst nur denselben Lauf an wie `flushGuardianRelayOutbox` — der Aufrufer bekommt nichts in die Hand, und die Empfaenger-Menge ist dieselbe (1824)" },
  // 1885: der zweite Griff zur Empfaenger-Liste in dieser Datei, und der
  // frueheste — er versiegelt beim Einreihen statt beim Senden. Nach aussen
  // aendert das nichts: die Umschlaege bleiben im Eintrag liegen, der Aufrufer
  // erfaehrt nur, OB eingereiht wurde.
  { datei: "src/app/lib/guardian-relay-outbox.ts", exp: "enqueueSealedGuardianRelay", art: "endet-hier",
    warum: "gibt `Promise<boolean>` zurueck — eingereiht oder nicht, keine Kennung. Die Empfaenger-Liste liest sie, um die Nutzlast SOFORT zu versiegeln (1885, 302: auf dem Kind-Geraet darf kein lesbarer Fremd-Klartext warten); die fertigen Umschlaege bleiben im Warteschlangen-Eintrag liegen und gehen erst im Sende-Lauf hinaus. Aus dem `boolean` ist keine Auffaecherung baubar, und FUER WEN versiegelt wird, steht am `entwurf`-Eintrag `guardian-relay-crypto.ts` (1583) — dieselbe Antwort wie bei `flushGuardianRelayOutbox`" },
  { datei: "src/app/lib/guardian-relay-outbox.ts", exp: "handleGuardianRelayAck", art: "endet-hier",
    warum: "gibt `boolean` zurueck, keine Kennung. Die Empfaenger-Liste liest sie nur, um das quittierende Geraet zu FINDEN und seine Unterschrift mit dem dort verankerten Schluessel zu pruefen (1824) — es geht nichts hinaus, und eine Kennung, die nicht in der Liste steht, macht nichts zugestellt" },
  { datei: "src/app/lib/presence-watch-list.ts", exp: "presenceWatchList", art: "nachschlag",
    warum: "gibt die Kennungen zurueck, nach denen die Inbox-Leitung den EIGENEN Server fragt (`watchIds`) — Nachschlag, keine Nutzlast an einen Dritten; dieselbe Klasse wie `pruneTombstonedKnownDevices`, gemessen in 1583 (Restflaeche am `entwurf`-Eintrag `presence-watch-list.ts`). Bis 1377f stand dieselbe Liste in `useInboxListener` (dort als `endet-hier` eingeordnet), und `update_presence` schickte eine KUERZERE als `auth`" },

  // Diese sechs erreichen die Tuer erst, seit die MUSTER-Tueren dieselbe
  // Fortpflanzung haben wie die Modul-Tueren (1561as). Alle sechs hingen vorher
  // an einem Argument-Wert bzw. einer Zeichenkette, und daran kann kein Import
  // binden — sie waren nicht eingeordnet, sondern unsichtbar.
  { datei: "src/app/components/KreisScreen.tsx", exp: "KreisScreen", art: "endet-hier",
    warum: "Bildschirm-Komponente, gibt JSX zurueck — dieselbe Klasse wie `App`. UND DAS IST NICHT DER GRUND, WARUM SIE DICHT IST: bis 1648g stand genau dieser Satz hier, waehrend die Komponente drei Sende-Ziel-Mengen INNERHALB ihrer selbst auffaecherte (1648e). Eine Auffaecherung, die nie durch die Export-Grenze tritt, sagt diese Ebene nicht — was hier wirklich hinausgeht, haelt Abschnitt 7. Der Index dient seit 1648g nur noch dem Falten der Anzeige, und diesmal ist das gemessen" },
  { datei: "src/app/hooks/use-p2p-handlers.ts", exp: "useP2PHandlers", art: "endet-hier",
    warum: "der Hook gibt nichts zurueck (`void`, er registriert nur Effekte) — UND DAS IST NICHT DER GRUND, aus dem er dicht ist: genau dieser Satz stand bis 1648g bei `KreisScreen`, waehrend die Komponente innerhalb ihrer selbst auffaecherte. Der Grund ist ablesbar: die Tuer wird in der ganzen Datei GENAU EINMAL beruehrt, in `onDeviceRoster`, und dort nur als `.length > 0`. Es wird keine Kennung entnommen, also gibt es innerhalb nichts, was aufzufaechern waere. Die Geraete-Listen, die diese Datei sonst anfasst, kommen aus `getAttestedContactDevices` (belegt, keine Tuer)" },
  { datei: "src/app/lib/task-invitations.ts", exp: "isSenderAccountBound", art: "endet-hier",
    warum: "gibt `boolean` zurueck, keine Kennung — daraus ist keine Auffaecherung baubar. Die Berechtigungs-Fassung daneben ist `isSenderAccountProven`, und wo eine Berechtigung entschieden wird, steht auch sie (`share-consent.ts` nutzt `bound` fuer den Anzeige-Filter, `proven` fuer die Freigabe)" },

  // Die zwei aus dem Kind-Weg (1589). Sie beruehren die siebte Tuer
  // (`purgePersonLocally`), und bei beiden ist der Grund derselbe und er ist
  // ABLESBAR, nicht behauptet: die Rueckgabe wird an der einzigen Aufruf-Stelle
  // GAR NICHT ENTGEGENGENOMMEN — kein `const { deviceIds } = …`, keine Bindung,
  // aus der sich spaeter etwas adressieren liesse. Nur der dritte Bezieher
  // (`App.tsx`) nimmt sie, und der ist an der Tuer selbst eingeordnet.
  //
  // Und ausdruecklich NICHT „gibt JSX zurueck, also dicht": genau dieser Satz
  // stand bis 1648g bei `KreisScreen`, waehrend die Komponente INNERHALB ihrer
  // selbst auffaecherte. Eine Auffaecherung, die nie durch die Export-Grenze
  // tritt, sieht diese Ebene nicht — hier gibt es keine, weil es nichts gibt,
  // was aufzufaechern waere.
  { datei: "src/app/components/settings/FamilyTab.tsx", exp: "FamilyTab", art: "endet-hier",
    warum: "der Knopf „Kind entfernen“ ruft die Tuer und verwirft ihre Rueckgabe; hinein gehen die Gruppen-Kennungen (`zusaetzlicheIds`), heraus kommt nichts, was die Komponente in die Hand bekaeme" },
  { datei: "src/app/hooks/use-child-actions.ts", exp: "createChildActionHandlers", art: "endet-hier",
    warum: "gibt Handler zurueck (`void` bzw. `Promise`), keine Kennungen; der eine Aufruf der Tuer steht in `handleChildUnlinked` und verwirft die Rueckgabe ebenfalls" },
];

/** Beruehrt dieser exportierte Knoten eine Tuer-Bindung dieser Datei? */
function beruehrt(knoten, namen) {
  let ja = false;
  const geh = (n) => {
    if (ja) return;
    if (ts.isIdentifier(n) && namen.has(n.text)) { ja = true; return; }
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)
        && namen.has(`${n.expression.text}.${n.name.text}`)) { ja = true; return; }
    ts.forEachChild(n, geh);
  };
  ts.forEachChild(knoten, geh);
  return ja;
}

const grenzFunde = [];
for (const [rel, a] of anweisungen) {
  const sf = baeume.get(rel);
  if (!sf) continue;
  // Tuer-Namen, die DIESE Datei in der Hand hat: importierte Bindungen …
  const namen = new Set();
  for (const g of a.namen) {
    if (g.art !== "import") continue;
    for (const teil of g.teile) if (traegt.has(`${g.ziel}|${teil.von}`)) namen.add(teil.als);
  }
  for (const g of a.vorgabe) if (traegt.has(`${g.ziel}|default`)) namen.add(g.lokal);
  for (const g of a.ns) for (const [k] of traegt) {
    const [d, name] = k.split("|");
    if (d === g.ziel) namen.add(`${g.lokal}.${name}`);
  }
  // … UND die Tuer-Exporte, die sie selbst deklariert (eine Huelle im selben
  // Modul braucht keinen Import — genau der `computeCallContactsPayload`-Fall).
  for (const [k] of traegt) {
    const [d, name] = k.split("|");
    if (d === rel) namen.add(name);
  }

  const text = texte.get(rel) ?? "";
  const oben = [];
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) oben.push({ nm: st.name.text, st });
    else if (ts.isClassDeclaration(st) && st.name) oben.push({ nm: st.name.text, st });
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) oben.push({ nm: d.name.text, st: d });
    }
  }

  // DIE MUSTER-TUEREN HABEN KEINEN NAMEN (1561as). `provenOnly: false` ist ein
  // Argument-Wert, der rohe Speicher-Schluessel eine Zeichenkette — ein Import
  // kann daran nichts binden, und darum begann ihr Besitz bisher NIRGENDS: die
  // Fortpflanzung setzte auf Namen auf und fand keinen Anfang. Gemessen (CEO,
  // von mir nachgestellt): eine Huelle in `menschen.ts` ueber `collapsePersons`
  // — die einzige Stelle mit `provenOnly: false` dort, und sie ist PRIVAT —
  // plus ein Aufrufer, 4 von 4 Laeufen gruen.
  //
  // Ihr Besitz beginnt darum bei der DEKLARATION, in deren Quelltext das Muster
  // steht; danach laeuft dieselbe Fortpflanzung wie bei den Modul-Tueren. Eine
  // Naht zwischen „Modul-Tuer" und „Muster-Tuer" waere genau die Stelle, an der
  // der Naechste stolpert.
  for (const tuer of TUEREN) {
    if (!tuer.muster || rel === tuer.heimat) continue;
    const einzeln = new RegExp(tuer.muster.source);   // ohne /g — `test` soll nicht wandern
    for (const o of oben) if (einzeln.test(text.slice(o.st.pos, o.st.end))) namen.add(o.nm);
  }

  if (!namen.size) continue;

  // INNERHALB DER DATEI WEITERGEBEN — beim Messen selbst gefunden (1561aq):
  // eine PRIVATE Hilfsfunktion, die die Tuer ruft, und eine exportierte Huelle
  // darueber. Gemessen: 4 von 4 Laeufen gruen, der Aufrufer ging frei. Dieselbe
  // Form wie der Befund selbst, nur eine Ebene tiefer — darum wird der
  // Tuer-Besitz hier erst INNERHALB der Datei fortgepflanzt, ueber beliebig
  // viele private Zwischenschritte, und danach gefragt, welcher EXPORT ihn hat.
  for (let runde = 0; runde < 12; runde++) {
    let neu = false;
    for (const o of oben) {
      if (namen.has(o.nm)) continue;
      if (beruehrt(o.st, namen)) { namen.add(o.nm); neu = true; }
    }
    if (!neu) break;
  }

  for (const st of sf.statements) {
    const mods = ts.canHaveModifiers(st) ? (ts.getModifiers(st) ?? []) : [];
    if (!mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const eigene = [];
    if (ts.isFunctionDeclaration(st) && st.name) eigene.push(st.name.text);
    else if (ts.isClassDeclaration(st) && st.name) eigene.push(st.name.text);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) eigene.push(d.name.text);
    } else continue;
    for (const nm of eigene) if (namen.has(nm)) grenzFunde.push(`${rel}|${nm}`);
  }
}

// Gegenprobe: findet der Durchgang ueberhaupt etwas? Eine leere Liste saehe aus
// wie „nichts umgepackt".
warnPoint(grenzFunde.length > 0, `Gegenprobe: der Durchgang findet umgepackte Tueren (${grenzFunde.length})`);

const istTuer = (k) => { const [d, n] = k.split("|"); return TUEREN.some((t) => t.modul === d && t.export === n); };
const grenzUnbekannt = grenzFunde.filter((k) => !istTuer(k) && !GRENZE.some((g) => `${g.datei}|${g.exp}` === k));
warnPoint(grenzUnbekannt.length === 0,
   `jeder Export, der eine Tuer beruehrt, ist eingeordnet${grenzUnbekannt.length ? ":\n     " + grenzUnbekannt.join("\n     ")
     + "\n     → entweder SELBST eine Tuer in TUEREN (dann werden seine Aufrufer gezaehlt)"
     + "\n       oder ein Eintrag in GRENZE mit einem Satz, warum bei ihm nichts durchgeht." : ""}`);

const grenzVerwaist = GRENZE.filter((g) => !grenzFunde.includes(`${g.datei}|${g.exp}`)).map((g) => `${g.datei}|${g.exp}`);
warnPoint(grenzVerwaist.length === 0,
   `kein Grenz-Eintrag ohne Treffer (einer ohne haelt nichts)${grenzVerwaist.length ? ": " + grenzVerwaist.join(", ") : ""}`);

const durch = grenzFunde.filter(istTuer);
// Die Aufzaehlung der ARTEN wird gezaehlt, nicht aufgeschrieben — sonst wird
// diese Zeile falsch, sobald eine neue Art dazukommt (bei `faltung`/`sperre` in
// 1561as genau passiert: hier stand „enden hier").
const nachArt = new Map();
for (const g of GRENZE) nachArt.set(g.art, (nachArt.get(g.art) ?? 0) + 1);
const artenText = [...nachArt].map(([a, n]) => `${n}× ${a}`).join(", ");
console.log(`     ${grenzFunde.length} Exporte beruehren eine Tuer: ${durch.length} sind selbst Tuer, ${GRENZE.length} eingeordnet (${artenText})`);

const offen = ERLAUBT.filter((e) => e.art === "offen");
console.log(`     ${ERLAUBT.length} benannte Stellen, davon ${offen.length} als RESTFLAECHE (Frage nicht abgeschlossen):`);
for (const e of offen) console.log(`       · ${e.datei} — ${e.warum}`);
// `entwurf` ist gemessen und entschieden — und traegt trotzdem eine
// Restflaeche. Sie wird genannt, damit der naechste Finder sie liest, bevor er
// dieselbe Runde dreht.
const entwurf = ERLAUBT.filter((e) => e.art === "entwurf");
console.log(`     ${entwurf.length} als ENTWURF (gemessen, roh mit Grund, Restflaeche im Eintrag):`);
for (const e of entwurf) console.log(`       · ${e.datei} | ${e.tuer}`);

// Und die schwerere Haelfte daneben: `leck` ist nicht ungemessen, sondern
// GEMESSEN ERREICHBAR. Sie steht ueber BEIDE Listen (eine Stelle kann an der
// Tuer und an der Export-Grenze zugleich eingeordnet sein — der Kreis-Fall ist
// genau das), damit sie nicht in der einen genannt und in der anderen
// verschwiegen wird.
const leck = [...ERLAUBT, ...GRENZE].filter((e) => e.art === "leck");
console.log(`     ${leck.length} Einordnungen GEMESSEN ERREICHBAR (**S13** gerissen, Reparatur beauftragt):`);
for (const e of leck) console.log(`       · ${e.datei} | ${e.tuer ?? e.exp} — ${e.warum}`);

// ── 7. Die Sende-Stellen selbst greifen zur richtigen Tuer ──────────────────
// Abschnitt 6 sagt, dass niemand die FALSCHE Tuer benutzt. Er sagt nicht, dass
// die Sende-Stellen die RICHTIGE benutzen — eine Stelle, die gar nichts mehr
// auffaechert, kaeme dort ebenso durch. Drei davon stecken in `App.tsx` und
// lassen sich nicht importieren (React-Hooks); sie haengen darum als
// Quelltext-Riegel dran.
console.log("\n── 7. Die Sende-Stellen greifen zur Empfaenger-Tuer ──");
const appSrc = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
// SEIT 1661b IST DIE KETTE HIER EINE STUFE LAENGER, UND DAS IST DER GRUND, WARUM
// SIE ALS KETTE GEPRUEFT WIRD. `App.tsx` fragt nicht mehr `deliveryFanOut`
// selbst, sondern die ZEILE `group-call` der Zustell-Tabelle — und deren Spalte 1
// (`person-devices`) loest ueber genau diese Empfaenger-Tuer auf. Die Zusage ist
// unveraendert („die Klingel-Ziele kommen aus der Tuer, nicht aus dem vollen
// Index"), sie wird nur ueber zwei Glieder statt ueber eines eingeloest. Ein
// Riegel, der weiter nach dem alten Aufruf faende, waere seit dem Umhaengen
// falsch rot — und ein Eintrag, der bei einem fremden Umbau ausschlaegt, wird
// weggeklickt statt gelesen (1575c). Also beide Glieder, und das zweite aus dem
// ECHTEN Modul statt aus einer Abschrift.
// Seit 1825y holt App.tsx die Klingel-Ziele ueber den Live-Fanout
// (`openDirectFanout`) statt ueber die reine Frage — dieselbe Zeile, nur mit
// Ausweis und mit einer Meldung an die Karte. Die Zusage ist unveraendert.
warnPoint(/openDirectFanout\(\s*["']group-call["']/.test(appSrc),
   "Gruppen-Anruf: die Klingel-Ziele kommen aus der Zeile `group-call`");
ok(DELIVERY_RULES["group-call"].targets.how === "person-devices",
   `und diese Zeile faechert ueber die Empfaenger-Tuer auf (${DELIVERY_RULES["group-call"].targets.how})`);
const pipelineSrc = readFileSync(new URL("../src/app/lib/delivery-pipeline.ts", import.meta.url), "utf8");
warnPoint(/case "person-devices"[\s\S]{0,400}buildDeliveryIndex\(\)/.test(pipelineSrc),
   "und `person-devices` holt seinen Index wirklich aus dieser Tuer");
// Die Gegenprobe auf das letzte Muster: es darf nicht auf JEDEN Zweig passen.
warnPoint(!/case "anchor-only"[\s\S]{0,200}buildDeliveryIndex\(\)/.test(pipelineSrc),
   "Gegenprobe: `anchor-only` faechert NICHT ueber die Tuer auf — das Muster misst wirklich");
warnPoint(appSrc.includes('deliveryFanOut([identity.deviceId, ...round.guardianIds], { exclude: identity.deviceId })'),
   "Familien-Runde: die Verwalter-Liste geht an deliveryFanOut-Ziele");
warnPoint(appSrc.includes('const index = buildDeliveryIndex();'),
   "Klingel-Abbruch: die Geschwister kommen aus buildDeliveryIndex");
warnPoint(!/buildPersonIndex\(\s*\)/.test(appSrc), "App.tsx baut nirgends mehr einen Index ohne Ansage");
const rewardsSrc = readFileSync(new URL("../src/app/lib/family-rewards.ts", import.meta.url), "utf8");
warnPoint(rewardsSrc.includes("deliveryFanOut([childDeviceId, ...guardianIds]"),
   "familyRewardTargets faechert ueber die Empfaenger-Tuer auf");
const deliverySrc = readFileSync(new URL("../src/app/lib/delivery-targets.ts", import.meta.url), "utf8");
warnPoint(deliverySrc.includes("buildPersonIndex({ provenOnly: true })") && !/provenOnly:\s*false/.test(deliverySrc),
   "die Tuer selbst kennt nur den Beweis-Modus — sie hat keinen Schalter");

// ── Der Kreis (1648g) ──────────────────────────────────────────────────────
// Die Komponente haelt BEIDE Indizes: der volle faltet die Anzeige, der
// Beweis-Index adressiert. Bis 1648g war es einer fuer beides, und ein Fremder
// stand damit in jeder Sende-Menge des Kreises (1648e).
//
// DIE BINDUNGEN WERDEN AUS DER QUELLE GELESEN, NICHT HINGESCHRIEBEN (1575c).
// `personIndex`, `deliveryIndex`, `recipientDevicesOf` sind lokale Namen, die
// 1648g gerade erst vergeben hat — stuenden sie hier fest, wuerde dieser Lauf
// bei einer durchgehenden Umbenennung falsch rot, und ein Eintrag, der bei
// fremden Umbauten rot wird, wird weggeklickt statt gelesen. Gefragt wird
// darum nach den IMPORTIERTEN Namen (die sind die Zusage) und nach der
// BEZIEHUNG dazwischen.
const kreisSrc = readFileSync(new URL("../src/app/components/KreisScreen.tsx", import.meta.url), "utf8");
const vollB = kreisSrc.match(/(\w+)\s*:\s*buildPersonIndex\(/)?.[1];
const tuerB = kreisSrc.match(/(\w+)\s*:\s*buildDeliveryIndex\(/)?.[1];
warnPoint(!!vollB && !!tuerB, `Kreis: beide Indizes stehen im Schnappschuss (${vollB} / ${tuerB})`);
// Der VOLLE Index faechert in dieser Datei genau EINMAL auf — die Anzeige-
// Faltung. Jede weitere Auffaecherung ueber ihn ist eine neue Sende-Gefahr und
// gehoert eingeordnet, bevor sie steht.
const vollFan = vollB ? (kreisSrc.match(new RegExp(`\\b${vollB}\\.devicesOf\\s*\\(`, "g")) ?? []).length : -1;
warnPoint(vollFan === 1, `Kreis: der volle Index faechert genau 1× auf (Anzeige-Faltung) — gezaehlt ${vollFan}`);
// Und die drei Sende-Mengen haengen an der Empfaenger-Tuer. Ihre Namen sind
// NICHT neu (`pocketTargetsFor`, `momentFanoutTargets`, `memberDevicesWithMe`
// standen alle schon vorher da) — gemessen wird, welcher Index in ihrem Koerper
// vorkommt.
// Die Deklaration endet bei der ersten Zeile, die wieder auf ihrer eigenen
// Einrueckung beginnt — schliessende Klammern gehoeren noch dazu (dort steht die
// Abhaengigkeits-Liste eines `useCallback`, und die nennt den Index ebenfalls).
// Ohne diese Grenze lief `memberDevicesWithMe` (eine Zeile tief im JSX) ueber
// 29 334 Zeichen und pruefte damit halb `KreisScreen.tsx` — zufaellig gruen,
// und beim naechsten fremden Umbau zufaellig rot.
const koerper = (name) => {
  const m = kreisSrc.match(new RegExp(`^([ ]*)const ${name}\\b`, "m"));
  if (!m) return null;
  const zeilen = kreisSrc.slice(m.index).split("\n");
  const tiefe = m[1].length;
  const out = [zeilen[0]];
  for (const z of zeilen.slice(1)) {
    if (!z.trim()) { out.push(z); continue; }
    if (z.length - z.trimStart().length <= tiefe) {
      if (/^[)}\]]/.test(z.trimStart())) out.push(z);
      break;
    }
    out.push(z);
  }
  return out.join("\n");
};
//
// GEFRAGT WIRD NACH DER KETTE, NICHT NACH DEM NAMEN IM KOERPER. `memberDevicesWithMe`
// nennt den vollen Index gar nicht — es nennt eine MENGE, die ihn zwei Schritte
// weiter liest. Ein Riegel, der nur den Koerper durchsucht, bliebe bei genau dem
// Rueckfall gruen, der am naechsten liegt (beim Bauen dieses Abschnitts gemessen:
// der Mutant „Bereiche zurueck auf die Anzeige-Menge" war gruen). Darum wird die
// Erben-Kette abgelaufen: Erbe ist, wer einen Erben AUFRUFT, INDIZIERT oder an ihm
// eine Eigenschaft liest. Bloss `snapshot` anzufassen macht niemanden zum Erben —
// sonst waere jede Zeile der Datei einer.
const erbe = (koerperText, name) => new RegExp(`\\b${name}\\s*[.([]`).test(koerperText);
const vollErben = new Set([vollB]);
for (let runde = 0; runde < 8; runde++) {
  let gewachsen = false;
  for (const m of kreisSrc.matchAll(/^[ ]*const (\w+)\b/gm)) {
    const nm = m[1];
    if (vollErben.has(nm)) continue;
    const k = koerper(nm);
    if (!k) continue;
    const rumpf = k.slice(k.indexOf("=") + 1);
    if ([...vollErben].some((e) => erbe(rumpf, e))) { vollErben.add(nm); gewachsen = true; }
  }
  if (!gewachsen) break;
}
// Gegenprobe: die Kette findet ueberhaupt etwas. Eine leere Menge saehe aus wie
// „nichts haengt am vollen Index" und liesse jede Zeile darunter trivial durch.
warnPoint(vollErben.size > 2, `Kreis: die Anzeige-Kette am vollen Index ist aufgeloest (${vollErben.size} Bindungen)`);
for (const [was, name] of [
  ["Taschengeld (R2-Flaeche)", "pocketTargetsFor"],
  ["der Momente-Fanout", "momentFanoutTargets"],
  ["die Gruppen-Bereiche", "memberDevicesWithMe"],
]) {
  const k = koerper(name);
  // Gegenprobe zuerst: ein Name, den es nicht mehr gibt, laege sonst still als
  // „haengt nicht am vollen Index" vor — also gruen aus dem falschen Grund.
  warnPoint(!!k && k.length > 40 && k.length < 3000,
     `Kreis: ${was} (${name}) ist da und der Schnitt sitzt (${k ? k.length : 0} Zeichen)`);
  if (!k) continue;
  warnPoint(!vollErben.has(name), `Kreis: ${was} haengt nirgends am vollen Index`);
}

// ── 8. Der ECHTE Versand: was wirklich hinausgeht ──────────────────────────
// Alles davor liest ZIEL-MENGEN ab. Das ist nicht dasselbe wie „der Text geht
// nur dorthin": `fanOutText` koennte seine Ziele auch woanders herholen, und
// eine gruene Ziel-Menge saehe genauso aus. Hier laeuft darum der echte
// Sende-Weg gegen einen Manager, der jeden `send()` mitschreibt — gemessen
// wird, in welche RAEUME der Text tatsaechlich uebergeben wurde.
//
// Das schliesst die Luecke, die Platz 5 benannt hat (1561p): „was bei einem
// echten Versand herausfaellt" war bis hierher gelesen, nicht gefahren.
//
// Verfassung ist Weg 2α — der schwere: Mallory reicht die ECHTE, beglaubigte
// Liste des Verwalters unter SEINER Absender-Kennung weiter. Er heilt nicht,
// das Hebel-2-Veto greift nie, und er verlangt kein Koennen.
//
// Der PREIS der Enge steht hier bewusst NICHT (ein ehrliches Zweitgeraet ohne
// beglaubigte Liste) — er gehoert 1562, und eine Zeile auf den heutigen Zustand
// wuerde beim Reparieren rot und haelt den Deploy auf.
console.log("\n── 8. Der echte Versand (fanOutText) ──");
{
  clearServerVerbuende();
  clearProvenKinship();
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
  }));
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: gHandy.deviceId, displayName: "B", addedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: mallory.deviceId, displayName: "M", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg), "Vorbedingung: die echte, beglaubigte Liste liegt vor");
  ok(await handleIncomingDeviceRoster(mallory.deviceId, guardian.msg), "Vorbedingung Weg 2α: dieselbe Liste, weitergereicht von Mallory");

  // GEGENPROBE ZUERST, und sie ist hier keine Formalie: ein Lauf, in dem der
  // Angriff gar nicht steht, meldet dasselbe Gruen wie ein dichter Riegel.
  // Genau das ist beim Bauen dieses Abschnitts passiert — mit der echten Liste
  // im Speicher vetot Hebel 2 den Weg 1, und „Mallory nicht bedient" hiess nur,
  // dass es nie einen Mallory im Ziel gab (1375).
  const weit = resolveAllKnownRooms(me.deviceId, gHandy.deviceId);
  const malloryRaum = weit.find((t) => t.deviceId === mallory.deviceId)?.roomId;
  const pcRaum = weit.find((t) => t.deviceId === gPc.deviceId)?.roomId;
  ok(!!malloryRaum, "Gegenprobe: im WEITEN Satz steht Mallory unter den Zielen fuer den Verwalter — der Angriff ist hergestellt");
  ok(!!pcRaum, "Gegenprobe: das ehrliche Zweitgeraet steht ebenfalls im Satz");

  const GEHEIM = "Kontostand 4711";
  const geschickt = [];
  const manager = {
    ensureFreshConnection: () => {},
    // Seit 1825p ein Ausweis statt eines Strings — gelesen ueber dasselbe
    // Register wie im echten Manager.
    send: async (raum, text) => { geschickt.push({ roomId: admitSendRoom(raum, "send", SEND_WAY_KINDS.send), text }); return true; },
  };
  // 1661b: `fanOutText` geht durch die Zustell-Tuer und weckt seither selbst —
  // der Weck-Griff ist darum Pflicht. Hier wird er nie gebraucht (der Manager
  // nimmt jede Sendung an), er gehoert aber zum Aufruf.
  const waker = { deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, signingKey: { keyType: "jwk", privateKeyJwk: me.privateKeyJwk } };
  const res = await fanOutText(manager, me.deviceId, gHandy.deviceId, GEHEIM, "m-1561", waker);

  ok(geschickt.length > 0, `Gegenprobe: der Versand ist ueberhaupt gelaufen (${geschickt.length}× send)`);
  ok(geschickt.every((x) => typeof x.roomId === "string"), "Gegenprobe: jede Sendung trug einen gueltigen Ausweis — sonst hiesse „nicht uebergeben“ nur „abgewiesen“");
  ok(!geschickt.some((x) => x.roomId === malloryRaum), "der Text wird Mallorys Raum NICHT uebergeben");
  ok(geschickt.some((x) => x.roomId === pcRaum), "das EHRLICHE Zweitgeraet des Verwalters bekommt ihn weiter");
  ok(res.delivered === true, "und der Versand gilt als zugestellt (P16: kein falsches Nein)");
}

// ── 9. Die privaten Geraete-Namen (peerProfilesFor) ────────────────────────
// Dieselbe Bauform, und diesmal stand die Zusage schon ueber der Funktion:
// „Damit erfaehrt kein Kontakt, welche Namen ich fuer die Geraete eines anderen
// vergeben habe." Sie hielt nicht — „seine geteilte Liste" war die ROHE, also
// die behauptete. Gemessen (1561t): ein Kontakt schreibt die Kennung eines
// Dritten in seine eigene Liste und bekommt meinen privaten Namen dafuer
// mitgeschickt. Eine Zusage im Quelltext, die nicht haelt, ist schlimmer als
// keine — sie beantwortet dem naechsten Leser genau die Frage, die er sich
// sonst gestellt haette.
//
// Der Empfaenger ist hier NICHT die Deckung: seine drei Riegel
// (`applyIncomingPeerProfiles` — nur Verwalter, nur signiert, nur eigene
// Geraete) entscheiden, was er UEBERNIMMT. Was er SIEHT, entscheidet allein
// diese Zeile. **S13** fragt nach dem Hinausgehen, nicht nach dem Anwenden.
console.log("\n── 9. Private Geraete-Namen (peerProfilesFor) ──");
{
  clearServerVerbuende();
  clearProvenKinship();
  store.clear();
  // Ich bin der Unbeteiligte — mit eigener Konto-Liste, sonst baut die
  // Roster-Nachricht gar nicht erst.
  store.set("aregoland_identity", JSON.stringify({
    deviceId: nobody.deviceId, publicKeyJwk: nobody.publicKeyJwk, privateKeyJwk: nobody.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", isMainDevice: true,
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: bystander.acct.publicKeyJwk, privateKeyJwk: bystander.acct.privateKeyJwk,
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key_cert", bystander.certs[nobody.deviceId]);
  store.set("aregoland_account_devices", JSON.stringify({
    [nobody.deviceId]: { deviceId: nobody.deviceId, publicKeyJwk: nobody.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: bystander.certs[nobody.deviceId] },
  }));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: gHandy.deviceId, displayName: "D", addedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: mallory.deviceId, displayName: "M", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg),
     "Vorbedingung: die echte, beglaubigte Liste des Dritten liegt vor");
  setPeerDeviceName(gPc.deviceId, "PC in der Kanzlei");

  // GEGENPROBE, ohne die der Rest nichts misst: geht der Name ueberhaupt je
  // hinaus? Ein Abschnitt, der nur „nicht geleckt" sagt, saehe genauso aus,
  // wenn der Steckbrief-Teil gar nicht mehr gebaut wuerde.
  const anBesitzer = await buildMyDeviceRosterMessage(gHandy.deviceId);
  ok((anBesitzer?.peerProfiles ?? []).some((r) => r.deviceId === gPc.deviceId),
     "Gegenprobe: dem BESITZER selbst schicke ich den Namen weiter");

  // Der Angriff: das fremde Geraet in die eigene Liste, sogar mit dessen
  // ECHTEM Zertifikat — der haerteste Weg (1561e: beglaubigt bleibt er 1).
  const forged = await forgeRoster(mallory, attacker.acct, attacker.certs[mallory.deviceId], [
    { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
    { deviceId: gPc.deviceId, publicKeyJwk: gPc.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: guardian.certs[gPc.deviceId] },
  ]);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, forged),
     "die Liste mit dem fremden Geraet wird angenommen (P16)");
  ok(getContactDevices(mallory.deviceId).some((d) => d.deviceId === gPc.deviceId),
     "Vorbedingung: das fremde Geraet liegt in der ROHEN Liste des Angreifers");
  ok(!getAttestedContactDevices(mallory.deviceId).some((d) => d.deviceId === gPc.deviceId),
     "Vorbedingung: und es ist dort NICHT beglaubigt");

  const anAngreifer = await buildMyDeviceRosterMessage(mallory.deviceId);
  ok(!(anAngreifer?.peerProfiles ?? []).some((r) => r.deviceId === gPc.deviceId),
     "der Angreifer bekommt meinen Namen fuer das FREMDE Geraet nicht");

  // Und der Anker faellt auch hier nicht weg (P16): sein eigenes, von mir
  // adressiertes Geraet ist keine Behauptung.
  setPeerDeviceName(mallory.deviceId, "Mallorys Handy");
  const nochmal = await buildMyDeviceRosterMessage(mallory.deviceId);
  ok((nochmal?.peerProfiles ?? []).some((r) => r.deviceId === mallory.deviceId),
     "den Namen fuer SEIN adressiertes Geraet bekommt er weiter (P16)");
}

// ── 10. Der EINGANG: wem dieses Geraet antwortet (1650) ─────────────────────
//
// WARUM DIESER ABSCHNITT UEBERHAUPT HIER STEHT. Bis 1650 war der Eingang in
// diesem Lauf nur EINGEORDNET, nicht gemessen: drei Eintraege mit dem Grund
// „einwaerts, hinaus geht dort nichts". Die Richtungs-Behauptung trug nicht —
// das Ergebnis von `resolveWakeupRoom` geht durch `requestDeliveryFrom` in
// `sendWakeup(…, 'deliver')`, und derselbe Raum-Satz traegt das
// Anruf-Empfaenger-Gate UND den an die native Huelle gespiegelten Satz. Gefahren
// hat es der Tester (1650e Ende zu Ende mit echtem Signaling-Server, 1652c fuer
// den Anruf-Eingang); hier steht der Riegel dagegen.
//
// UND WARUM NICHT NUR EINE EINORDNUNG: die zwei umgepackten Tueren
// (`allowedCallRooms`, `computeCallContactsPayload`) stehen seit 1650 nicht mehr
// in TUEREN, weil sie zu keiner behauptbaren Auffaecherung mehr fuehren. Damit
// haelt Abschnitt 6 dort nur noch EINE Haelfte: holt jemand `resolveAllKnownRooms`
// nach `native-call-gate.ts` zurueck, wird er rot. Die andere Haelfte — die
// EINGANGS-ENTSCHEIDUNG selbst (`isUnknownSender` fragt die Empfaenger-Tuer statt
// der rohen Liste) — beruehrt gar keine Tuer und waere strukturell unsichtbar.
// Genau diese Haelfte misst dieser Abschnitt.
console.log("\n── 10. Der Eingang: wem dieses Geraet antwortet ──");
{
  clearServerVerbuende();
  clearProvenKinship();
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
  }));
  // Eine ganz normale Welt: EIN Kontakt (der Verwalter), sonst nichts. Der
  // Unbeteiligte ist wirklich unbeteiligt — kein Kontakt, kein Chat, nichts.
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: gHandy.deviceId, displayName: "B", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  const raum = (peer) => deriveRoomId(me.deviceId, peer);

  // POSITIV-KONTROLLE ZUERST — sonst ist „kommt nicht durch" nicht von „ich
  // messe gar nichts" zu unterscheiden (1375).
  ok(isUnknownSender(gHandy.deviceId) === false, "Positiv-Kontrolle: der Kontakt selbst gilt als bekannt");
  ok(shouldDropIncomingFrom(gHandy.deviceId) === false, "Positiv-Kontrolle: sein Anruf kommt durch");
  ok(allowedCallRooms().includes(raum(gHandy.deviceId)), "Positiv-Kontrolle: sein Raum steht im gespiegelten Satz");
  ok(isUnknownSender(nobody.deviceId) === true, "V0: der Unbeteiligte ist ein Fremder");
  ok(shouldDropIncomingFrom(nobody.deviceId) === true, "V0: sein Anruf wird still verworfen (550q)");
  ok(!allowedCallRooms().includes(raum(nobody.deviceId)), "V0: und sein Raum steht nicht im gespiegelten Satz");

  // DER ANGRIFF: der Kontakt schreibt die Kennung des Unbeteiligten in seine
  // EIGENE Liste — ohne jedes Zertifikat, also eine reine Behauptung. Genau die
  // Verfassung, die der Tester gefahren hat.
  // Der Zeitstempel ist ALT, der echte Beleg weiter unten traegt den neueren:
  // sonst greift die LWW-Sperre und die spaetere ehrliche Liste koennte die
  // behauptete gar nicht mehr ersetzen (`upgradeAttestation` hebt bei GLEICHEM
  // Stempel nur den Beweis, nie die Geraete-Liste — Replay-Schutz, 1500). Das
  // ist eine Eigenschaft des Aufbaus, nicht der Zusage: waehrend des Angriffs
  // liegt ohnehin nur diese eine Liste da, und die zwei Gegenproben darunter
  // belegen, dass sie wirkt.
  const ALT = "2026-01-15T00:00:00.000Z";
  store.set("aregoland_contact_device_rosters", JSON.stringify({
    [gHandy.deviceId]: {
      devices: [
        { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: true, updatedAt: ALT },
        { deviceId: nobody.deviceId, publicKeyJwk: nobody.publicKeyJwk, isMain: false, updatedAt: ALT },
      ],
      updatedAt: ALT,
    },
  }));

  // GEGENPROBE: die Behauptung liegt wirklich vor, und sie WIRKT auch — im
  // vollen Index (Anzeige/Zuordnung, unveraendert richtig) ist der Unbeteiligte
  // jetzt ein Geraet des Kontakts. Ohne diese zwei Zeilen saehe ein misslungener
  // Aufbau genauso gruen aus wie ein haltender Riegel.
  ok(getContactDevices(gHandy.deviceId).some((d) => d.deviceId === nobody.deviceId),
     "Gegenprobe: die behauptete Kennung liegt in der rohen Liste");
  const vollerIndex = buildPersonIndex(FULL);
  ok(vollerIndex.personIdOf(nobody.deviceId) === vollerIndex.personIdOf(gHandy.deviceId),
     "Gegenprobe: im vollen Index ist der Unbeteiligte damit ein Geraet des Kontakts — der Angriff ist hergestellt");

  // DIE DREI TUEREN, jede einzeln.
  ok(isUnknownSender(nobody.deviceId) === true,
     "Tuer 2: die fremde Behauptung macht den Unbeteiligten NICHT zum bekannten Absender");
  ok(shouldDropIncomingFrom(nobody.deviceId) === true,
     "Tuer 2: sein Anruf wird weiter still verworfen — Aras' Regel 550n/550q haengt nicht an einer Behauptung");
  const raeume = allowedCallRooms();
  ok(!raeume.includes(raum(nobody.deviceId)),
     "Tuer 1: sein Raum loest keinen eingehenden Weckruf mehr auf (kein Rueck-Weckruf, S13)");
  ok(!computeCallContactsPayload().includes(raum(nobody.deviceId)),
     "Tuer 3: und er steht nicht im Satz an die native Huelle — der gesperrte Bildschirm klingelt nicht (S16)");
  ok(raeume.includes(raum(gHandy.deviceId)),
     "der ANKER faellt dabei nicht weg: der Raum des Kontakts steht unveraendert da (P16)");
  ok(JSON.parse(computeCallContactsPayload()).allowStrangers === false,
     "Vorbedingung des ganzen Abschnitts: der Fremd-Schalter stand die ganze Zeit auf AUS");

  // UND DIE EHRLICHE SEITE: mit einer BEGLAUBIGTEN Liste kommt das Zweitgeraet
  // des Kontakts weiterhin durch — sonst waere die Enge nicht bezahlt, sondern
  // nur teuer.
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg),
     "Vorbedingung: die echte, beglaubigte Liste des Kontakts kommt an");
  ok(isUnknownSender(gPc.deviceId) === false,
     "das BELEGTE Zweitgeraet gilt als bekannt");
  ok(shouldDropIncomingFrom(gPc.deviceId) === false,
     "sein Anruf kommt durch");
  ok(allowedCallRooms().includes(raum(gPc.deviceId)),
     "und sein Raum steht im gespiegelten Satz");
  // Der Beleg hebt den Unbeteiligten NICHT mit hoch — die beglaubigte Liste
  // fuehrt ihn gar nicht, und die alte Behauptung ist damit ueberschrieben.
  ok(isUnknownSender(nobody.deviceId) === true,
     "und der Unbeteiligte bleibt draussen, auch nachdem der Beleg da ist");
}

// ── 11. Der Weg fuer die alten Daten (S15, 1650) ────────────────────────────
//
// Die Enge aus Abschnitt 10 hat einen Preis, und er trifft auch BESTAND: ein vor
// 1606m abgelegter Eintrag traegt nur den alten `attested`-Schluss und kein
// Beweismaterial. `verifyStoredAttestations` uebergeht ihn (gemessen 1650h,
// `geprueft=0`) — aus eigener Kraft wird er nie wieder beglaubigt, und die
// ZUSATZ-Geraete dieses Kontakts kommen damit durch keine der drei Tueren mehr.
// **S15** sagt: ein Umbau bringt den Weg fuer die alten Daten mit. Der Weg ist
// `legacyRosterAnchors()` — der Aufrufer zieht damit einmal je Sitzung die
// Leitung zum ANKER hoch, dessen `connected` schickt die Liste samt Beleg neu.
//
// Zwei Haelften, und die zweite ist die, die man vergisst: er muss die
// Alt-Eintraege NENNEN, und er muss aufhoeren, sie zu nennen, sobald sie geheilt
// sind. Ohne die zweite waere das ein Dauer-Verbrauch bei jedem Start.
console.log("\n── 11. Der Weg fuer die alten Daten (S15) ──");
{
  clearServerVerbuende();
  clearProvenKinship();
  store.clear();
  // Der Beweis-Topf ist MODUL-WEIT und fluechtig — `store.clear()` raeumt ihn
  // nicht mit. Ohne diese Zeile traegt er noch den Schluss aus Abschnitt 10,
  // `upgradeAttestation` sieht „nichts Neues" und schreibt gar nicht; der Lauf
  // maesse dann den Nachhall des vorigen Abschnitts statt dieses Falls. In der
  // App ist der Topf nach einem Neustart leer, genau das wird hier hergestellt.
  heimatNs.clearProvenAttestations();
  const rohesGeraet = (d, main) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: main, updatedAt: STAMP });

  // Drei Eintraege nebeneinander — nur EINER ist Alt-Bestand.
  store.set("aregoland_contact_device_rosters", JSON.stringify({
    // (a) ALT: Schluss ohne Beleg — das ist der Migrations-Fall.
    [gHandy.deviceId]: { devices: [rohesGeraet(gHandy, true), rohesGeraet(gPc, false)], updatedAt: STAMP,
                         attested: [gHandy.deviceId, gPc.deviceId] },
    // (b) Eine reine Behauptung, die nie beglaubigt war: hier ist NICHTS zu
    //     heilen, sie gehoert nicht in die Liste (sonst waere jeder Start ein
    //     Anstoss an alle unbeglaubigten Kontakte).
    [mallory.deviceId]: { devices: [rohesGeraet(mallory, true)], updatedAt: STAMP },
  }));
  const alt1 = heimatNs.legacyRosterAnchors();
  ok(alt1.includes(gHandy.deviceId), "der Alt-Eintrag (Schluss ohne Beleg) wird genannt");
  ok(!alt1.includes(mallory.deviceId), "eine nie beglaubigte Behauptung wird NICHT genannt — dort ist nichts zu heilen");
  ok(alt1.length === 1, `Gegenprobe: genau einer, nicht alle (${alt1.length})`);

  // Und jetzt kommt der echte Beleg an — derselbe Weg wie in der App.
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg),
     "Vorbedingung: die echte, beglaubigte Liste kommt an");
  ok(getAttestedContactDevices(gHandy.deviceId).length === 2,
     "Vorbedingung: und sie belegt beide Geraete");
  const alt2 = heimatNs.legacyRosterAnchors();
  ok(!alt2.includes(gHandy.deviceId),
     "danach wird er NICHT mehr genannt — der Beleg schliesst ihn aus (kein Dauer-Anstoss)");
}

// ── 4703w: a second device that is its own contact entry lands in the person's chat ──
// Aras' PC on Emma's phone: both his devices are contact entries; the PC's
// proven roster names both, his phone's (older) one did not reach her. Before,
// the roster lookup for the PC landed on the PC itself and every PC message
// opened a second chat. Now the proven person index names the person's device
// (its main device — the phone) and the PC's room maps onto the phone's chat.
console.log("\n── 4703w: second device, own contact entry → the person's one chat ──");
{
  const { resolveCanonicalRoomId } = await import("../src/app/lib/app-helpers.ts");
  const person = await buildPerson(2);
  const [handy, pc] = person.devices;
  store.set("aregoland_identity", JSON.stringify({
    deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, privateKeyJwk: pc.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_devices_share_sig");
  const msgPc = await buildMyDeviceRosterMessage();
  const kind = await asChild(handy.deviceId, [handy.deviceId, pc.deviceId]);
  ok(await handleIncomingDeviceRoster(pc.deviceId, msgPc), "4703w: the PC's roster is taken (proven)");
  const pcRoom = deriveRoomId(kind.deviceId, pc.deviceId);
  const handyRoom = deriveRoomId(kind.deviceId, handy.deviceId);
  ok(resolveCanonicalRoomId(pcRoom, kind.deviceId) === handyRoom, "4703w: a PC message lands in the chat with the phone (the main device)");
  ok(resolveCanonicalRoomId(handyRoom, kind.deviceId) === handyRoom, "4703w: the phone's own room stays where it is");
  const stranger = await newDevice();
  const strangerRoom = deriveRoomId(kind.deviceId, stranger.deviceId);
  ok(resolveCanonicalRoomId(strangerRoom, kind.deviceId) === strangerRoom, "4703w: a device of nobody known keeps its room");

  // ── 4703z: the second chat that formed before 4703w folds into the one chat ──
  const chatsNs = await import("../src/app/lib/chats.ts");
  const { readDraft, writeDraft } = await import("../src/app/lib/drafts.ts");
  const { isChatMuted, setChatMuted } = await import("../src/app/lib/chat-mute.ts");
  const { foldPersonChats } = await import("../src/app/lib/person-chat-fold.ts");
  const msg = (id, sender, iso) => ({ id, text: id, sender, timestamp: iso, at: Date.parse(iso), status: "delivered", type: "text" });
  chatsNs.saveHistory(handyRoom, [msg("h1", "them", "2026-11-10T10:00:00Z"), msg("h2", "me", "2026-11-12T10:00:00Z")], { mirror: false });
  chatsNs.saveHistory(pcRoom, [msg("p1", "them", "2026-11-11T10:00:00Z"), msg("p2", "them", "2026-11-13T10:00:00Z")], { mirror: false });
  chatsNs.savePersistedChat({ id: handy.deviceId, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "h2", time: "10:00", sortKey: Date.parse("2026-11-12T10:00:00Z"), unreadCount: 0, roomId: handyRoom });
  chatsNs.savePersistedChat({ id: pc.deviceId, name: "Aras", avatarUrl: "", isGroup: false, lastMessage: "p2", time: "10:00", sortKey: Date.parse("2026-11-13T10:00:00Z"), unreadCount: 0, roomId: pcRoom });
  chatsNs.incrementChatUnread(pc.deviceId); chatsNs.incrementChatUnread(pc.deviceId);
  writeDraft(`chat:${pcRoom}`, "halb getippt");
  setChatMuted(pc.deviceId, true);
  const before = chatsNs.loadPersistedChats().filter((c) => !c.isGroup).length;
  ok(foldPersonChats() === 1, "4703z: one second chat folded");
  const ids = chatsNs.loadHistory(handyRoom).map((m) => m.id).join(",");
  ok(ids === "h1,p1,h2,p2", `4703z: one history, by time, nothing lost (${ids})`);
  ok(chatsNs.loadHistory(pcRoom).length === 0, "4703z: the second room's history is empty");
  const cards = chatsNs.loadPersistedChats().filter((c) => !c.isGroup);
  ok(cards.length === before - 1 && !cards.some((c) => c.id === pc.deviceId), "4703z: the second chat's card is gone");
  const card = cards.find((c) => c.id === handy.deviceId);
  ok(card?.unreadCount === 2, `4703z: its unread count is added (${card?.unreadCount})`);
  ok(card?.lastMessage === "p2", `4703z: the newer preview wins (${card?.lastMessage})`);
  ok(readDraft(`chat:${handyRoom}`) === "halb getippt" && readDraft(`chat:${pcRoom}`) === "", "4703z: the draft moves along, never dropped");
  ok(isChatMuted(handy.deviceId) && !isChatMuted(pc.deviceId), "4703z: a muted second chat leaves the person's chat muted");
  ok(foldPersonChats() === 0 && chatsNs.loadHistory(handyRoom).length === 4, "4703z: a second run folds nothing and doubles nothing");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
