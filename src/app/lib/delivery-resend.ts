/**
 * The resend door: every repetition out of a queue goes through here
 * (Deckblatt 1825, step D, Card 0.68).
 *
 * WHY IT EXISTS. The delivery door ({@link deliver}) sends to each target
 * exactly once. What stays lying is sent by a queue at the next connect, or by
 * the delta rebuilder when the other side asks "what came since X?". These ways
 * went past the diagnostics: how often something was resent, and whether the
 * resend ran over the relay, stood nowhere. Yet that is exactly the case that
 * matters: a device comes back after a long pause and sends everything at
 * once, possibly over our relay server.
 *
 * THE FORM IS NOT A SECOND MEASURING POINT PER WAY, IT IS A BOLT. The send ways
 * of the {@link P2PManager} that belong to a row of the delivery table send
 * only with an AUSWEIS ({@link SendRoom}). A resend way gets one ONLY here, for
 * as long as the callback of {@link resendFromQueue} runs. The manager checks
 * it by value when sending, not by type: a string, an entry read back from
 * storage, a copy, or an Ausweis after the callback is none, and the way does
 * not send. Whoever sends an entry of these kinds out of a queue again
 * therefore has to go through this function, and it reports to the probe
 * (**S12**: made impossible, not forbidden). This module claims the origin
 * "resend" when it loads; there is no second one. What still gets through is
 * named in the head of `send-room.ts` and in Card 0.68.
 *
 * WHAT IS NOT REPORTED THIS WAY, named and complete: the list stands below as
 * {@link RESEND_WAYS_WITHOUT_ROW}. It is derived from the resend blocks, not
 * kept by hand. These sends have no row in the table; their send ways take a
 * plain `string` and never arrive here. Whoever sends one of them through the
 * door gives its way an Ausweis, and from then on its resend reports too,
 * because it cannot do otherwise.
 *
 * WHAT IT CHANGES, AND WHAT NOT. Since 2148b it holds back a queue resend
 * whose last send is too recent (the spacing, see {@link resendFromQueue}).
 * When the callback runs, it runs at once and exactly once, and its result
 * comes back unchanged; the probe measures beside it.
 */

import { waitsForReceipt, type DeliveryKind } from "@/app/lib/delivery-pipeline";
import { openResendNote, type ReceiptExpectation, type ResendVia } from "@/app/lib/delivery-diag";
import { claimSendRoomIssuer, sendRoomWasUsed, type SendRoom } from "@/app/lib/send-room";
import { noteDoorSend, resendNotDue } from "@/app/lib/resend-spacing";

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
 * Frist tragen; ihr Transport ist dabei geblieben, wo er war. Ihre Sende-Wege
 * stehen darum weiter in dieser Liste (die beiden der Terminanfrage gingen mit
 * ihr, 3300g): `sendCalendarRsvp`,
 * `sendCalendarProposal`, `sendCalendarProposalResponse`,
 * `sendEventAlternativeProposal`, `sendFamilyReward`,
 * `sendTaskStatusUpdate`, `sendTaskListItemStatus`, `sendTaskInviteDecline`,
 * `sendTaskApprovalReport`, `sendTaskApprovalDecision`. Their ways still take
 * a plain `string`, so none of them presents an Ausweis. Since 4098 (3642au
 * item 3) the calendar flush sends its four through this door anyway — the
 * callback ignores the room it gets: their resend is spaced here, noted here
 * and reported to the probe; only the Ausweis check does not hold them. The
 * six task and reward kinds still resend past the door (`task-invitations.ts`,
 * cover 4099): their resend reports nothing to the probe yet, the named
 * remainder of this rebuild.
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
  "sendMomentMediaRequest",
  "sendPocketMoneyConfig",
  "sendPocketMoneyEntry",
  "sendPocketMoneyRequest",
  "sendProfileShare",
  "sendRoomTaskComment",
  "sendRoomTaskRemove",
  "sendRoomTaskUpsert",
  "sendShoppingList",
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
  if (!waitsForReceipt(req.kind)) return "sort-no";
  return req.receipt ? "yes" : "none";
}

/**
 * Send an entry out of a queue once more, and report it to the diagnostics.
 *
 * `send` gets the Ausweis for the room and returns whether the line took the
 * bytes (the same meaning as at the door: taken, not arrived). The Ausweis is
 * valid only while `send` runs; whoever keeps it and uses it later sends
 * nothing. If the callback never presents it and still says "not taken", the
 * reason stands in the row (1825z). If `send` throws, this function throws
 * too, and it is reported as not taken.
 *
 * 2148b: THE SPACING IS ENFORCED HERE, NOT IN EACH QUEUE. A queue resend of an
 * entry that waits for a receipt answers `"not-due"` without sending while the
 * entry's last send is younger than `resendSpacingMs` (`resend-spacing.ts`) of its
 * unacknowledged runs (15 s, doubling per run, at most 5 min — the let-up of
 * 2042a). The caller skips the entry and goes on with the next one: it was
 * already sent, so the FIFO order is not at stake. Only a queue resend can get
 * this answer; the delta path (`via: "delta"`) keeps its plain `boolean`.
 */
export async function resendFromQueue(
  req: ResendRequest & { via: "delta" },
  send: (room: SendRoom) => Promise<boolean>,
): Promise<boolean>;
export async function resendFromQueue(
  req: ResendRequest,
  send: (room: SendRoom) => Promise<boolean>,
): Promise<boolean | "not-due">;
export async function resendFromQueue(
  req: ResendRequest,
  send: (room: SendRoom) => Promise<boolean>,
): Promise<boolean | "not-due"> {
  const spaced = waitsForReceipt(req.kind);
  if (
    spaced &&
    req.via === "queue" &&
    req.unackedBefore !== null &&
    resendNotDue(req.kind, req.roomId, req.receipt, req.unackedBefore)
  ) {
    return "not-due";
  }
  const note = openResendNote({
    kind: req.kind,
    roomId: req.roomId,
    receipt: req.receipt,
    expectation: expectationFor(req),
    attempt: req.via === "queue" && req.unackedBefore !== null ? req.unackedBefore + 2 : null,
    via: req.via,
  });
  let ok = false;
  const startedAt = Date.now();
  const room = resendIssuer.issue(req.roomId, req.kind);
  try {
    ok = await send(room);
    if (ok && spaced) noteDoorSend(req.kind, req.roomId, req.receipt, startedAt, req.via === "queue" ? req.unackedBefore ?? 0 : 0);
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
