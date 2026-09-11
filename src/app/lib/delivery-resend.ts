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
 * gehören, nehmen einen {@link SendRoom} — und den bekommt ein Nachsende-Weg
 * NUR hier, im Rückruf von {@link resendFromQueue}. Wer eine Sendung dieser
 * Sorten aus einer Warteschlange noch einmal verschickt, geht also zwangsläufig
 * durch diese Funktion, und sie meldet an die Sonde (**S12**: unmöglich
 * gemacht, nicht verboten). Einen zweiten Weg zum Wiederholungs-Raum gibt es
 * nicht: `sendRoomForReplay` darf außer hier niemand rufen, und ein roher
 * Typ-Cast auf die Marke ist verboten — beides hält
 * `tests/send-room-riegel.smoke.mjs` im Gate. Die Umwege um den Namen herum
 * (`as any`, `@ts-expect-error`, der Winkel-Cast) fängt
 * `tests/send-room-herkunft.smoke.mjs` am Typ, nicht am Wortlaut; was sich
 * strukturell nicht fangen lässt, steht dort im Kopf und in Card 0.68.
 *
 * WAS DAMIT NICHT GEMELDET WIRD — benannt: Sendungen, die KEINE Zeile in der
 * Tabelle haben (Termin-Antwort, Vorschlag, Aufgaben-Status, Taschengeld,
 * Einkaufsliste, Familien-Runde, Raum-Aufgaben, Abwesenheit …). Ihre Sende-Wege
 * nehmen einen gewöhnlichen `string`; sie haben keine Sorte, unter der sie in
 * der Karte stünden, und eine geratene Zeile ist schlimmer als keine (**A17**).
 * Wer eine davon durch die Tür schickt, brandet ihren Weg — und ab dann meldet
 * auch ihr Nachsenden, weil es nicht mehr anders kann.
 *
 * WAS SIE NICHT ÄNDERT: das Senden selbst. Der Rückruf läuft sofort und genau
 * einmal, sein Ergebnis kommt unverändert zurück; die Sonde misst daneben.
 */

import { DELIVERY_RULES, type DeliveryKind } from "@/app/lib/delivery-pipeline";
import { openResendNote, type ReceiptExpectation, type ResendVia } from "@/app/lib/delivery-diag";
import { sendRoomForReplay, type SendRoom } from "@/app/lib/send-room";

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
 * `send` bekommt den markierten Raum und gibt zurück, ob die Leitung die Bytes
 * genommen hat (dieselbe Bedeutung wie an der Tür: angenommen, nicht
 * angekommen). Wirft `send`, wirft auch diese Funktion — gemeldet wird es als
 * nicht angenommen.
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
  try {
    ok = await send(sendRoomForReplay(req.roomId));
    return ok;
  } finally {
    note?.done(ok);
  }
}
