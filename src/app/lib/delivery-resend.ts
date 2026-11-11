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

import type { DeliveryKind } from "@/app/lib/delivery-pipeline";
import { openResendNote, type ReceiptExpectation, type ResendVia } from "@/app/lib/delivery-diag";
import { claimSendRoomIssuer, sendRoomRefused, sendRoomRejections, type SendRoom } from "@/app/lib/send-room";
import { noteDoorSend } from "@/app/lib/resend-spacing";
import { deliveryAct, deliveryNum } from "@/app/lib/core/delivery-core";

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
 * and reported to the probe; only the Ausweis check does not hold them. Since
 * 4099 the task flush does the same with its six task and reward kinds
 * (`task-invitations.ts`): every queue resend of the ten is spaced, noted and
 * reported here.
 *
 * **Die Liste wird nicht von Hand gepflegt.** `tests/send-room-ausweis.smoke.mjs`
 * leitet sie aus den Nachsende-Blöcken der vier Module ab (Flush-Ketten und
 * Delta-Nachlieferer) und wird rot, sobald hier etwas fehlt oder zu viel steht.
 * Der Anlass: die Aufzählung stand in Card 0.68 und war um vier Wege veraltet,
 * ohne dass es jemandem auffiel (Befund des Prüfers, 1825an).
 *
 * Two of them used to weigh more than the rest and stood in the card as well:
 * `sendChatClear`, which ran in the same loop as text and file, and the two
 * that resend a whole history or all shared appointments packet by packet.
 * All three have their rows now (`chat-clear` since 4349, the history restore
 * since 4349b, the shared appointments back since 4349c).
 */
export const RESEND_WAYS_WITHOUT_ROW: readonly string[] = Object.freeze([
  "sendAvatarChunks",
  "sendCalendarProposal",
  "sendCalendarProposalResponse",
  "sendCalendarRsvp",
  "sendDeviceRoster",
  "sendEventAlternativeProposal",
  "sendFamilyReward",
  "sendMomentMediaRequest",
  "sendProfileShare",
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
 * 4454w: the door's plan for one resend is the core's (card 0 part
 * `delivery`, `transport::delivery::resend::resend_open`): whether it is held
 * as not due, whether a receipt comes back — from the ROW, the same question
 * the door parks by — the attempt number and the count its send record
 * carries. Infinity and NaN travel as their names.
 */
type ResendOpen =
  | { notDue: true }
  | { notDue: false; spaced: boolean; expectation: ReceiptExpectation | "none"; attempt: number | string | null; noteUnacked: number | string };

const asNumber = (n: number | string): number => (typeof n === "string" ? Number(n) : n);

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
  const plan = deliveryAct<ResendOpen>({
    op: "resendOpen",
    kind: req.kind,
    room: req.roomId,
    receipt: req.receipt,
    unacked: req.unackedBefore === null ? null : deliveryNum(req.unackedBefore),
    via: req.via,
    now: Date.now(),
  });
  if (plan.notDue) return "not-due";
  const note = openResendNote({
    kind: req.kind,
    roomId: req.roomId,
    receipt: req.receipt,
    expectation: plan.expectation,
    attempt: plan.attempt === null ? null : asNumber(plan.attempt),
    via: req.via,
  });
  let ok = false;
  const startedAt = Date.now();
  const room = resendIssuer.issue(req.roomId, req.kind);
  const rejectionsBefore = sendRoomRejections();
  try {
    ok = await send(room);
    if (ok && plan.spaced) noteDoorSend(req.kind, req.roomId, req.receipt, startedAt, asNumber(plan.noteUnacked));
    return ok;
  } finally {
    // Hat der Rückruf den Ausweis nie vorgelegt UND hat ein Sende-Weg dabei
    // abgewiesen, ist nichts hinausgegangen, WEIL er abgewiesen wurde — nicht,
    // weil die Leitung die Bytes nicht nahm (1825z). Ohne Abweisung ist es ein
    // Weg, der den Raum-String nimmt und keine Leitung fand (4540c).
    const ausweisUnbenutzt = !ok && sendRoomRefused(room, rejectionsBefore);
    resendIssuer.revoke(room);
    note?.done(ok, ausweisUnbenutzt);
  }
}
