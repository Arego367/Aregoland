/**
 * „Absagen" in the conflict dialog (Welle D / 1080b) — outside the screen, so a
 * gate run can drive the same code the dialog runs (1988).
 *
 * The conflict list is built from the calendar's display events, where a
 * received invitation stands as `invite-<eventId>`. The invitation, the answer
 * to the organizer and its line (Card 0.89) all go by the bare id — so the
 * prefix is stripped here, once, where the dialog hands the event over.
 */
import type { CalendarEvent } from "@/app/types";
import { answerInvitation } from "@/app/lib/calendar-invitations";

/** Which way a decline went — the invitation's answer, or the own appointment's decline to its invitees. */
export type ConflictDeclineWay = "answer" | "to-invitees" | "none";

export function declineConflictEvent(
  ev: CalendarEvent,
  myDeviceId: string | undefined,
  newId: () => string,
): ConflictDeclineWay {
  // Invited appointment (another organizer) → answer `declined`.
  if (ev.organizerDeviceId && ev.organizerDeviceId !== myDeviceId) {
    answerInvitation(ev.id.replace("invite-", ""), "declined");
    return "answer";
  }
  // Own appointment with invitees → the decline packet to every invitee.
  if (ev.invitees && ev.invitees.length > 0) {
    for (const inv of ev.invitees) {
      if (myDeviceId && inv.deviceId !== myDeviceId) {
        window.dispatchEvent(new CustomEvent("aregoland-send-event-alternative-proposal", {
          detail: {
            targetDeviceId: inv.deviceId,
            eventId: ev.id,
            proposalId: newId(),
            kind: "decline",
            note: undefined,
          },
        }));
      }
    }
    return "to-invitees";
  }
  return "none";
}
