/**
 * Das Nein beim Verbindungsaufbau — und was es mit den wartenden Sendungen
 * macht (Deckblatt 1831).
 *
 * DIE REGEL, die hier ausgeführt wird, steht in **S2** unter „Warten hat eine
 * Frist — ein Nein kommt sofort": Weiß das Gerät, dass eine Sendung nicht
 * ankommen wird, sagt es das und hört auf — kein weiterer Versuch, kein Umweg
 * über den Boten, keine sieben Tage. Weiß es das nicht (die Gegenseite ist weg
 * oder schweigt), wartet die Sendung bis zu ihrer Frist.
 *
 * WOHER DAS NEIN KOMMT: Der Server sagt beim Beitritt in einen Paar-Raum, ob
 * dieser durch eine Sperre getrennt ist (`abgewiesen` im `joined`) — und zwar
 * nur der nachgewiesenen Kennung selbst (**S17**). Bis dahin sah ein
 * Sperrender von außen aus wie verbunden und schweigend (gemessen, Tester
 * 1801s §2); das Absender-Gerät erfuhr die Sperre gar nicht und probierte
 * weiter. Aras, 1831h: „wir wollen das die Sende box diese Nachricht sofort
 * aufhört zu senden […] wenn die Versuche nicht klappt, wird er es auch durch
 * TURN versuchen. Nichts davon wollen wir."
 *
 * WAS ES SCHREIBT, IST KEIN GRUND, SONDERN EINE FRIST. Es setzt dasselbe Feld,
 * das die Uhr und der Deckel setzen (`triesUntil`), nur auf JETZT. Danach steht
 * in keiner Zeile, welcher der drei Auslöser es war — der Zustand trägt keinen
 * Grund, auch keinen maschinenlesbaren, den eine Oberfläche später doch zeigen
 * könnte (**P9**). Dass der ZEITPUNKT es einem Aufmerksamen trotzdem sagt, ist
 * gewollt und steht so in S2; verborgen war die Sperre ohnehin nie, wer seine
 * Warteschlange auslas, sah sie (**S12** — ein Schalter ist kein Schutz).
 *
 * DIE VIER AUFRUFE UNTEN SIND DIE VIER WARTESCHLANGEN, und das ist der
 * Schwachpunkt dieser Datei: Wer eine fünfte baut und sie hier vergisst, sendet
 * gegen eine Sperre weiter. Dagegen steht kein Übersetzer, sondern ein
 * Prüflauf, der beide Seiten aus dem Quelltext ableitet statt sie abzuschreiben
 * (`tests/delivery-frist.smoke.mjs`).
 */

import { setPendingOrderDeadlines, setPendingFileDeadlines } from "@/app/lib/chats";
import { setCalendarPendingDeadlines } from "@/app/lib/calendar-invitations";
import { setTaskPendingDeadlines } from "@/app/lib/task-invitations";

/**
 * Beendet das Versuchen für ALLES, was zu diesem Paar-Raum wartet.
 *
 * Entfernt nichts: Jede Sendung bleibt beim Absender liegen — die Datei samt
 * Bytes —, steht dort als „nicht zugestellt" und kann erneut gesendet werden
 * (**P16**). Ein erneutes Senden beginnt eine neue Frist.
 *
 * Idempotent: die Setzer ziehen eine Frist nur herunter, nie hinaus
 * (`Math.min`), und schreiben nichts, wenn sich nichts ändert. Ein zweites Nein
 * für denselben Raum kostet also nichts.
 */
export function endTryingForRoom(roomId: string, until: number = Date.now()): Promise<void> {
  if (!roomId) return Promise.resolve();
  setPendingOrderDeadlines(roomId, until);
  setCalendarPendingDeadlines(roomId, until);
  setTaskPendingDeadlines(roomId, until);
  // Die Datei-Warteschlange liegt in IndexedDB und schreibt asynchron. Sie ist
  // der Grund, warum diese Funktion ein Versprechen zurueckgibt: wer wissen
  // will, ob das Nein wirklich ueberall angekommen ist, muss es abwarten
  // koennen — sonst misst eine Pruefung ihre eigene Wartezeit statt der Sache.
  return setPendingFileDeadlines(roomId, until);
}
