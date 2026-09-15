/**
 * Die Nachsende-Tür — jede Wiederholung aus einer Warteschlange geht hier
 * durch (Deckblatt 1825, Schritt D, Card 0.68).
 *
 * DER ANLASS. Die Zustell-Tür ({@link deliver}) sendet je Ziel genau einmal.
 * Was liegen bleibt, schickt eine Warteschlange beim nächsten Verbinden — oder
 * der Delta-Nachlieferer, wenn die Gegenseite „was kam seit X?" fragt. Diese
 * Wege gingen an der Diagnose vorbei: wie oft nachgesendet wurde und ob das
 * Nachsenden über den Notweg lief, stand nirgends. Genau das ist aber der Fall,
 * um den es geht — ein Gerät kommt nach langer Pause zurück und schickt alles
 * auf einmal, womöglich über unseren Relay-Server.
 *
 * DIE BAUFORM IST KEINE ZWEITE MESS-STELLE JE WEG, sondern ein Riegel: die
 * Sende-Wege des {@link P2PManager}, die zu einer Zeile der Zustell-Tabelle
 * gehören, senden nur mit einem AUSWEIS ({@link SendRoom}) — und den bekommt
 * ein Nachsende-Weg NUR hier, für die Dauer des Rückrufs von
 * {@link resendFromQueue}. Der Manager prüft ihn beim Senden am Wert, nicht am
 * Typ: ein String, ein zurückgelesener Eintrag, eine Kopie oder ein Ausweis
 * nach dem Rückruf ist keiner, und der Weg sendet nicht. Wer eine Sendung
 * dieser Sorten aus einer Warteschlange noch einmal verschickt, geht also
 * zwangsläufig durch diese Funktion, und sie meldet an die Sonde (**S12**:
 * unmöglich gemacht, nicht verboten). Die Herkunft „resend" holt dieses Modul
 * beim Laden; ein zweites Mal gibt es sie nicht. Was trotzdem durchkommt, steht
 * benannt im Kopf von `send-room.ts` und in Card 0.68.
 *
 * WAS DAMIT NICHT GEMELDET WIRD — benannt, und zwar vollständig: die Liste
 * steht unten als {@link RESEND_WAYS_WITHOUT_ROW} und wird aus den
 * Nachsende-Blöcken abgeleitet, nicht von Hand gepflegt. Diese Sendungen haben
 * keine Zeile in der Tabelle; ihre Sende-Wege nehmen einen gewöhnlichen
 * `string` und kommen nie hier an. Wer eine davon durch die Tür schickt,
 * brandet ihren Weg — und ab dann meldet auch ihr Nachsenden, weil es nicht
 * mehr anders kann.
 *
 * WAS SIE NICHT ÄNDERT: das Senden selbst. Der Rückruf läuft sofort und genau
 * einmal, sein Ergebnis kommt unverändert zurück; die Sonde misst daneben.
 */

import { DELIVERY_RULES, type DeliveryKind } from "@/app/lib/delivery-pipeline";
import { openResendNote, type ReceiptExpectation, type ResendVia } from "@/app/lib/delivery-diag";
import { claimSendRoomIssuer, sendRoomWasUsed, type SendRoom } from "@/app/lib/send-room";

/** Der Aussteller der Nachsende-Tür — geholt beim Laden, nur hier. */
const resendIssuer = claimSendRoomIssuer("resend");
if (import.meta.hot) import.meta.hot.dispose(() => resendIssuer.release());

/**
 * DIE WIEDERHOLUNGEN OHNE AUSWEIS — der Ausweg aus **P5**, namentlich.
 *
 * Diese Sende-Wege verlangen KEINEN Ausweis: sie nehmen einen gewöhnlichen
 * `string`, kommen nie an die Nachsende-Tür und stehen darum auch nicht in der
 * Karte. Eine geratene Zeile wäre schlimmer als keine (**A17**) — aber
 * verschwiegen wird es nicht: hier stehen sie, und wer einen Weg brandet,
 * verschwindet von selbst aus dieser Liste.
 *
 * **SEIT 1874 IST „ohne Ausweis" NICHT MEHR DASSELBE WIE „ohne Zeile".** Zwölf
 * Sorten haben eine Zeile bekommen, damit ihre Warteschlangen-Einträge eine
 * Frist tragen; ihr Transport ist dabei geblieben, wo er war. Ihre zwölf
 * Sende-Wege stehen darum weiter in dieser Liste: `sendCalendarRsvp`,
 * `sendCalendarProposal`, `sendCalendarProposalResponse`, `sendSlotRequest`,
 * `sendSlotResponse`, `sendEventAlternativeProposal`, `sendFamilyReward`,
 * `sendTaskStatusUpdate`, `sendTaskListItemStatus`, `sendTaskInviteDecline`,
 * `sendTaskApprovalReport`, `sendTaskApprovalDecision`. Was das kostet, steht
 * hier und nicht in einer Fußnote: ihr Nachsenden meldet der Sonde nichts — es
 * fehlt in der Welle, so wie vor 1874 auch. Das ist die benannte Restfläche
 * dieses Umbaus und keine stille.
 *
 * **Die Liste wird nicht von Hand gepflegt.** `tests/send-room-ausweis.smoke.mjs`
 * leitet sie aus den Nachsende-Blöcken der vier Module ab (Flush-Ketten und
 * Delta-Nachlieferer) und wird rot, sobald hier etwas fehlt oder zu viel steht.
 * Der Anlass: die Aufzählung stand in Card 0.68 und war um vier Wege veraltet,
 * ohne dass es jemandem auffiel (Befund des Prüfers, 1825an).
 *
 * ZWEI DAVON WIEGEN SCHWERER ALS DIE ÜBRIGEN, und darum stehen sie auch in der
 * Card: `sendChatClear` läuft in derselben Schleife wie Text und Datei (wer die
 * Karte liest, sieht die zwei gemeldet und ahnt nicht, dass daneben noch etwas
 * lief), und `sendHistoryRestoreChunk`/`sendCalendarResyncOffer` schicken den
 * ganzen Verlauf bzw. alle Termine paketweise neu — genau die Last, für die die
 * Welle gebaut wurde, und die Welle zählt sie nicht mit.
 */
export const RESEND_WAYS_WITHOUT_ROW: readonly string[] = Object.freeze([
  "sendAbsenceRelay",
  "sendAttachment",
  "sendAvatarChunks",
  "sendBookingRelay",
  "sendCalendarProposal",
  "sendCalendarProposalResponse",
  "sendCalendarResyncOffer",
  "sendCalendarRsvp",
  "sendChatClear",
  "sendDeviceRoster",
  "sendEdit",
  "sendEventAlternativeProposal",
  "sendFamilyReward",
  "sendFamilyRound",
  "sendGroupAreaConfig",
  "sendHistoryRestoreChunk",
  "sendHistoryRestoreRequest",
  "sendMlsWelcome",
  "sendPocketMoneyConfig",
  "sendPocketMoneyEntry",
  "sendPocketMoneyRequest",
  "sendProfileShare",
  "sendRoomTaskComment",
  "sendRoomTaskRemove",
  "sendRoomTaskUpsert",
  "sendShoppingList",
  "sendSlotRequest",
  "sendSlotResponse",
  "sendTaskApprovalDecision",
  "sendTaskApprovalReport",
  "sendTaskInviteDecline",
  "sendTaskListItemStatus",
  "sendTaskStatusUpdate",
]);

/** Was ein Nachsende-Weg über den Eintrag sagt, den er noch einmal verschickt. */
export interface ResendRequest {
  /**
   * Die Zeile der Zustell-Tür, unter der der Eintrag hinausging. Pflicht — ein
   * Nachsenden ohne Sorte gibt es hier nicht, dafür braucht es keinen
   * markierten Raum.
   */
  kind: DeliveryKind;
  /** Der Paar-Raum, aus dessen Warteschlange der Eintrag kommt. */
  roomId: string;
  /**
   * Die Kennung, auf die die Gegenseite quittiert — die msgId bei Text und
   * Datei, sonst die Kennung der Tür (`_ob`). `null`, wenn dieses Nachsenden
   * keine trägt: dann wird auch keine Quittung erwartet.
   */
  receipt: string | null;
  /**
   * Wie oft die Leitung diesen Eintrag schon angenommen hat, OHNE dass eine
   * Quittung kam — der Zähler der Warteschlange (der, an dem der Deckel hängt).
   * Daraus wird die Versuchs-Nummer: die Tür war Versuch 1, das erste
   * Nachsenden ist Versuch 2. `null`, wenn der Weg nicht zählt (Delta).
   */
  unackedBefore: number | null;
  via: ResendVia;
}

/**
 * Kommt für dieses Nachsenden eine Quittung zurück? Aus der ZEILE — dieselbe
 * Frage, nach der die Tür vormerkt und ihre Kennung mintet — und daraus, ob
 * der Weg überhaupt eine Kennung trägt.
 */
function expectationFor(req: ResendRequest): ReceiptExpectation | "none" {
  const d = DELIVERY_RULES[req.kind].durability;
  if (d.parkAt === "none" || d.clearedBy !== "ack") return "sort-no";
  return req.receipt ? "yes" : "none";
}

/**
 * Einen Eintrag aus einer Warteschlange noch einmal verschicken — und es der
 * Diagnose melden.
 *
 * `send` bekommt den Ausweis für den Raum und gibt zurück, ob die Leitung die
 * Bytes genommen hat (dieselbe Bedeutung wie an der Tür: angenommen, nicht
 * angekommen). Der Ausweis gilt nur, solange `send` läuft — wer ihn aufhebt und
 * später benutzt, sendet nichts. Legt der Rückruf ihn gar nicht vor und sagt
 * trotzdem „nicht angenommen", steht der Grund in der Zeile (1825z). Wirft `send`, wirft auch diese Funktion —
 * gemeldet wird es als nicht angenommen.
 */
export async function resendFromQueue(
  req: ResendRequest,
  send: (room: SendRoom) => Promise<boolean>,
): Promise<boolean> {
  const note = openResendNote({
    kind: req.kind,
    roomId: req.roomId,
    receipt: req.receipt,
    expectation: expectationFor(req),
    attempt: req.via === "queue" && req.unackedBefore !== null ? req.unackedBefore + 2 : null,
    via: req.via,
  });
  let ok = false;
  const room = resendIssuer.issue(req.roomId, req.kind);
  try {
    ok = await send(room);
    return ok;
  } finally {
    // Hat der Rückruf den Ausweis nie vorgelegt, ist nichts hinausgegangen,
    // WEIL ein Sende-Weg ihn abgewiesen hat — nicht, weil die Leitung die Bytes
    // nicht nahm. In der Karte stand beides gleich da (1825z).
    const ausweisUnbenutzt = !ok && !sendRoomWasUsed(room);
    resendIssuer.revoke(room);
    note?.done(ok, ausweisUnbenutzt);
  }
}
