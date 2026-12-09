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
 * DIE AUFRUFE UNTEN SIND DIE WARTESCHLANGEN, und das ist der Schwachpunkt
 * dieser Datei: Wer eine weitere baut und sie hier vergisst, sendet gegen eine
 * Sperre weiter. Dagegen steht kein Übersetzer, sondern ein Prüflauf, der beide
 * Seiten aus dem Quelltext ableitet statt sie abzuschreiben
 * (`tests/delivery-frist.smoke.mjs`).
 *
 * 1874 — DIE FÜNFTE IST DIE KONTAKT-ANFRAGE. Sie hat einen eigenen Speicher und
 * ging darum an dieser Datei vorbei: eine Anfrage an jemanden, der den Absender
 * gesperrt hat, klopfte weiter an, bis ihre Frist ablief. Gemessen (1874c): in
 * keiner der Warteschlangen mit eigenem Speicher kam „Sperre" überhaupt vor.
 * Das war ein gerissenes Versprechen aus **S2** („ein Nein kommt sofort") und
 * kein Schönheitsfehler.
 */

import { setPendingOrderDeadlines, setPendingFileDeadlines } from "@/app/lib/chats";
import { setCalendarPendingDeadlines } from "@/app/lib/calendar-invitations";
import { setTaskPendingDeadlines } from "@/app/lib/task-invitations";
import { setContactOutboxDeadlines } from "@/app/lib/contact-outbox";
import { targetOfRoom, setOrderDeadlines } from "@/app/lib/delivery-queue";
import { forgetAbsenceOf } from "@/app/lib/contact-absence-store";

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
  // 1874: Die Kontakt-Sender-Outbox führt je ZIEL-Gerät, nicht je Raum — der
  // Raum wird darum hier aufgelöst. Ist es keiner dieses Kontos, passiert
  // nichts; ein Nein für einen fremden Raum gibt es nicht.
  const ziel = targetOfRoom(roomId);
  if (ziel) setContactOutboxDeadlines(ziel, until);
  // 1827: a No also takes the contact's absence off this device — it would
  // otherwise hold the stamped „now" past its end (`expiry.absence`), and a
  // blocked contact never gets anything of the other (0.1.110).
  if (ziel) forgetAbsenceOf(ziel);
  // Die Datei-Warteschlange liegt in IndexedDB und schreibt asynchron. Sie ist
  // der Grund, warum diese Funktion ein Versprechen zurueckgibt: wer wissen
  // will, ob das Nein wirklich ueberall angekommen ist, muss es abwarten
  // koennen — sonst misst eine Pruefung ihre eigene Wartezeit statt der Sache.
  return setPendingFileDeadlines(roomId, until);
}

/**
 * 5975 (option C, part C3) — THE FIFTH SOURCE OF THE NO: my contact's Nest
 * answered `nest_mail_undeliverable` (signed by its key): none of their
 * devices took the mail within 7 days and the Nest deleted it. That is
 * certain knowledge that it will not arrive, so the trying of exactly these
 * orders ends now — per receipt, not for the whole room: the other orders to
 * that contact may still arrive. Nothing is removed; they stand as
 * „nicht zugestellt" and can be sent again (**P16**), no reason shown (**P9**).
 */
export function endTryingForReceipts(roomId: string, receipts: string[], until: number = Date.now()): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  for (const r of receipts) if (r) setOrderDeadlines(target, until, r);
}
