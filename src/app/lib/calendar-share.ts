/**
 * Calendar invitations at the share-consent gate (864, `share-consent.ts`).
 *
 * „Annehmen" accepts, „Ablehnen" declines — both as an answer to the organizer.
 * 1988: before, both were only stored locally and the organizer saw
 * „Ausstehend" forever (**P16**). The answer goes through `answerInvitation`,
 * the same way as the answer buttons of an appointment: parked, with its
 * deadline, with its line (Card 0.89).
 *
 * What triggers what:
 * - `apply` runs on „Annehmen" AND when a device sync clears the prompt
 *   (`reconcilePendingShares`) — so it only files the invitation, it never answers.
 * - `onAccept` runs ONLY on a tap of „Annehmen". The `pending` guard stays: an
 *   answer already given elsewhere is neither overwritten nor sent again.
 * - `onDecline` runs ONLY on a tap of „Ablehnen" — always this person's own
 *   answer, so no guard.
 */
import { registerShareHandler } from "@/app/lib/share-consent";
import { addInvitation, answerInvitation, loadInvitations } from "@/app/lib/calendar-invitations";

type InvitePayload = { invite: Parameters<typeof addInvitation>[0] };

registerShareHandler("calendar", {
  isKnown: (p) => {
    const eventId = (p as InvitePayload).invite.eventId;
    return loadInvitations().some((i) => i.eventId === eventId);
  },
  apply: (p) => {
    addInvitation((p as InvitePayload).invite);
  },
  onAccept: (p) => {
    const eventId = (p as InvitePayload).invite.eventId;
    const rec = loadInvitations().find((i) => i.eventId === eventId);
    if (rec?.myStatus === "pending") answerInvitation(eventId, "accepted");
  },
  // Filed as `declined` (hidden in the calendar, `invitationsToEvents` filters
  // declined) + the decline to the organizer.
  onDecline: (p) => {
    const invite = (p as InvitePayload).invite;
    addInvitation(invite);
    answerInvitation(invite.eventId, "declined");
  },
});
