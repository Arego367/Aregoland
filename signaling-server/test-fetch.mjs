// Test-Helfer: HTTP-Anfragen eines Smokes — jede auf einer FRISCHEN Verbindung.
//
// Anlass 1566: `al-id-voucher.smoke.mjs` fiel im Deploy-Gate (Phase 1b) mit
// `TypeError: fetch failed` um. Das riss den Deploy fuer ALLE, nicht nur fuer den
// Schreibenden: faellt in Phase 1b etwas um, bricht die Phase ab und der Rest des
// Gates laeuft gar nicht mehr.
//
// WAS DA PASSIERT, in drei Schritten:
//
//   1. Node haelt eine benutzte HTTP-Verbindung offen und legt sie in einen Pool
//      (keep-alive). Die naechste Anfrage an denselben Server nimmt sie wieder —
//      das spart den Verbindungsaufbau.
//   2. Der SERVER raeumt so eine liegende Verbindung nach `server.keepAliveTimeout`
//      weg. Das sind 5000 ms (Node-Vorgabe; `server.js` aendert sie nicht).
//   3. Der CLIENT wirft sie nach seiner eigenen, kuerzeren Frist ebenfalls weg —
//      ABER er braucht dafuer den Event-Loop. Steht der still, laeuft seine Uhr
//      nicht mit. Der Server misst derweil in echter Zeit, denn er ist ein
//      EIGENER Prozess und von der Blockade des Tests nicht betroffen.
//
// Genau das tut `spawnSync`: es haelt den Event-Loop komplett an, bis der
// Unterprozess fertig ist. Ein Smoke, der ein Kommandozeilen-Werkzeug mehrfach am
// Stueck aufruft, steht damit Sekunden. Danach reicht der Pool eine Verbindung
// heraus, die der Server laengst gekappt hat: `UND_ERR_SOCKET` ("other side
// closed"), nach aussen `TypeError: fetch failed`.
//
// GEMESSEN (02.09.2026, Server im eigenen Prozess, Luecke jeweils 7400 ms):
//   * Luecke ABGEWARTET (Event-Loop laeuft)  →  0 von 10 rot
//   * Luecke BLOCKIERT  (spawnSync)          → 10 von 10 rot
// Es ist also der stehende Event-Loop, nicht die Laenge der Luecke. Eine Pause
// von einer Minute ist harmlos, solange der Test sie abwartet.
//
// GEMESSEN, wie lang er stehen muss (blockiert, je 12 Laeufe):
//   4000 ms →  0 von 12 rot        6000 ms → 12 von 12 rot
//   5000 ms →  0 von 12 rot        8000 ms → 12 von 12 rot
//   5200 ms →  0 von 12 rot       12000 ms → 12 von 12 rot
//   5600 ms →  0 von 12 rot
// Die Kante liegt zwischen 5,6 und 6 Sekunden und ist scharf — kein Uebergang,
// in dem es mal so und mal so ausgeht. Genauer ist sie nicht eingegrenzt, und
// fuer die Reparatur reicht, dass es eine gibt: hier wird nichts an einer Zahl
// entlanggebaut.
//
// UND AUF WELCHER MASCHINE — die Zahlen oben gelten nicht ueberall. Alle sind auf
// einer Arbeitsplatz-Maschine mit Node 22.22.1 gemessen. Auf dem Bau-Server
// (Node 24.18.0, undici 7) tritt der Schaden GAR NICHT ein: 0 von 27 Laeufen,
// ueber Blockade 7,4 / 12 / 20 / 40 s und Vorlauf 1 / 2 / 4 / 8 / 20 Anfragen
// hinweg, gegen den echten `server.js` wie gegen einen Stellvertreter (1571).
// undici 7 reicht eine vom Server gekappte Verbindung nicht mehr aus dem Pool
// heraus. Gegenprobe auf DERSELBEN Maschine, die „liegt an der Maschine"
// ausschliesst: laedt man auf Node 22 zusaetzlich `undici@7.28.0` — das belegt
// denselben globalen Verteiler, den das eingebaute `fetch` benutzt —, faellt es
// dort ebenfalls auf 0 von 6.
//
// DAS NIMMT DEM HELFER NICHTS, und wer ihn deswegen ausbauen will, hat die halbe
// Lage gesehen. Das Gate laeuft nicht nur auf dem Bau-Server: gefunden wurde
// dieser Fehler bei einem Gate-Lauf auf einer Arbeitsplatz-Maschine, und dort ist
// er echt (12 von 12). Ein Schutz, der davon lebt, dass jeder die richtige
// Node-Fassung faehrt, ist keiner (S12). Wer ihn wegnehmen will, muss zuerst
// zeigen, dass NIEMAND das Gate mehr auf Node 22 faehrt.
//
// UND SO NAH LIEGT DER ALLTAG DARAN. Gemessen wurde je Anfrage, wie lang der
// Event-Loop unmittelbar VOR ihr stillstand — nicht die laengste Strecke des
// ganzen Laufs, denn gefaehrlich ist allein die Pause direkt vor einer Anfrage:
//   `al-id-voucher.smoke.mjs`      92 Anfragen, davon 1 ueber der Kante: 7821 ms
//                                  (die naechstgroesste 4803 ms, also darunter)
//   `al-id-forced-swap.smoke.mjs`  77 Anfragen, davon 1 ueber der Kante: 6371 ms
//   `al-id-swap.smoke.mjs`         24 Anfragen, groesste 5105 ms — ueber der
//                                  5000-ms-Frist des Servers, unter der Kante
//   `al-id-guardian-notice.smoke.mjs` 23 Anfragen, groesste 508 ms
// In jedem betroffenen Lauf ist es also GENAU EINE Anfrage, die im Feuer steht —
// bei `al-id-voucher` die aus Zeile 311, also genau die, die im Gate umfiel.
//
// DASS ES TROTZDEM SELTEN KNALLT, gehoert dazu und ist kein Widerspruch: ueber
// der Kante zu liegen macht den Bruch MOEGLICH, nicht sicher. Laeuft der Loop
// wieder an, liegen zwei Dinge gleichzeitig an — die Aufraeum-Meldung des toten
// Sockets und die neue Anfrage. Kommt das Aufraeumen zuerst, holt sich der
// Client eine frische Verbindung und alles ist gut; kommt die Anfrage zuerst,
// geht sie auf die tote Leitung. Nachgemessen am kaputten Stand von
// `al-id-voucher`: 0 von 15 Laeufen rot (allein). Im Deckblatt waren es 2 von 24,
// und der eine davon ist der Gate-Lauf — zusammen also 2 von 39, grob jeder
// zwanzigste Lauf. Wer nur ein paar Laeufe macht und gruen sieht, hat darum
// nichts belegt; genau diese Falle steht auch im Deckblatt. Und genau darum
// wird hier nicht die eine Zeile entschaerft, sondern die Wiederverwendung
// abgestellt: gegen ein Wettrennen hilft nur, es gar nicht erst zu starten.
//
// WAS DIESE STELLE ZUSICHERT: An jeder Anfrage steht `Connection: close`. Der
// Server schliesst danach selbst, der Client legt nichts in den Pool. Es gibt
// also keine liegende Verbindung mehr, die veralten koennte — der Schutz haengt
// nicht daran, dass jemand eine Frist richtig waehlt oder eine Blockade kurz
// genug haelt (S12: Schutz wird unmoeglich gemacht, nicht verboten).
//
// WAS SIE NICHT IST: eine Verlaengerung. Keine Frist wird hochgesetzt — weder die
// des Servers noch eine Wartezeit im Test.
//
// WAS ES KOSTET: einen Verbindungsaufbau je Anfrage. Ueber die Rueckschleife sind
// das Bruchteile einer Millisekunde; `al-id-voucher.smoke.mjs` mit seinen 92
// Anfragen lief davon nicht messbar laenger (Zahlen im Kopf jenes Smokes).
//
// SO WIRD SIE BENUTZT — der Import verdeckt das globale `fetch` fuer die GANZE
// Datei. Das ist der Zweck und nicht ein Nebeneffekt: eine spaeter dazu
// geschriebene Anfrage ist damit mitgeschuetzt, ohne dass jemand daran denken
// muss. Ein Schutz, den man je Aufrufstelle wiederholen muesste, waere wieder
// einer, den man vergessen kann.
//
//     import { fetch } from './test-fetch.mjs';
//
// WER SIE HEUTE BENUTZT — alle vier Smokes, die ein Kommandozeilen-Werkzeug per
// `spawnSync` aufrufen und daneben HTTP sprechen: `al-id-voucher`,
// `al-id-forced-swap`, `al-id-swap`, `al-id-guardian-notice`.
//
// UND ZWAR ALLE VIER, nicht nur die zwei, die heute ueber der Kante liegen.
// Gemessen ist die Lage ungleich (Zahlen oben): zwei haben je eine Anfrage
// jenseits der Kante, eine liegt mit 5105 ms ueber der 5000-ms-Frist des Servers
// und knapp darunter, eine ist mit 508 ms weit weg. Nach betroffenen Smokes zu
// sortieren waere hier aber genau der falsche Schnitt: die Zahl haengt daran, wie
// lang ein `spawnSync` auf DIESER Maschine an DIESEM Tag braucht, und sie
// wandert mit jeder Zeile, die jemand dem Smoke hinzufuegt. Ein Schutz, der
// davon lebt, dass niemandes Pause ueber sechs Sekunden waechst, ist keiner
// (S12, P5) — dieselbe Begruendung wie bei der Ablage-Vergabe in Card 0.52.
//
// NICHT fuer einen Smoke, der keep-alive SELBST prueft: wer belegen will, dass
// der Server eine Verbindung nach einem 413 kappt (`readBody` in `server.js`,
// Deploy-Fehler #55), braucht die Wiederverwendung und darf hier nicht
// importieren — sonst prueft er eine Verbindung, die es nicht mehr gibt. Nach-
// gesehen 02.09.2026: kein Smoke haengt heute daran.
//
// DASS ES HAELT, misst `test-fetch.smoke.mjs` daneben — im selben Glob und damit
// im selben Deploy-Gate.

/**
 * Wie das globale `fetch`, nur ohne Wiederverwendung der Verbindung.
 *
 * `init.headers` darf alles sein, was `fetch` annimmt (einfaches Objekt, Paar-
 * Liste, `Headers`). Darum wird es durch `new Headers(...)` geschickt statt
 * gespreizt: ein gespreiztes `Headers`-Objekt gaebe `{}` — die Kopfzeilen des
 * Aufrufers waeren still weg, und der Smoke bekaeme statt einer Meldung ein
 * falsches Ergebnis.
 */
export function fetch(input, init = {}) {
  const headers = new Headers(init.headers);
  headers.set('connection', 'close');
  return globalThis.fetch(input, { ...init, headers });
}
