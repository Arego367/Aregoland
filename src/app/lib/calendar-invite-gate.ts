/**
 * 3005u: the consent decision for an incoming `calendar_invite` — ONE function,
 * called by the receive handler (`use-p2p-handlers.ts`, `onCalendarInvite`) and
 * driven by the smoke with the same input, so a test of it is a test of what
 * the handler does.
 *
 * A piece split from a series (`splitFrom`, 3195f) goes in without the
 * „Mit dir geteilt" question only when `seriesInvitationOf` names a series
 * this person took up — and even then behind the decline note and the child
 * lock (`gateIncomingShare` `seriesPiece`, 3005t). `splitFrom` is the
 * sender's word; a forged one finds no series and asks like any invitation.
 *
 * 4175: `toGuardian` — the gate dropped it for a child under 12 that has a
 * guardian: the handler holds it for the guardian's yes instead
 * (`holdCalendarInviteForGuardian`).
 */
import { childInviteGoesToGuardian, gateIncomingShare, type GateResult } from "@/app/lib/share-consent";
import { seriesInvitationOf, type ReceivedInvitation } from "@/app/lib/calendar-invitations";

export function decideCalendarInviteGate(args: {
  invite: { eventId: string; organizerDeviceId: string; title: string; blocked?: boolean; splitFrom?: string };
  peerId: string | null;
  /** The invitation already stored under this event id, if any. */
  existingInvite: ReceivedInvitation | undefined;
  /** What would be stored — the payload a parked question carries. */
  inviteRecord: unknown;
}): { gate: GateResult; seriesInvite: ReceivedInvitation | undefined; toGuardian: boolean } {
  const { invite, peerId, existingInvite, inviteRecord } = args;
  const seriesInvite = existingInvite ? undefined : seriesInvitationOf(invite.splitFrom, peerId);
  const gate = gateIncomingShare({
    kind: "calendar",
    objectId: invite.eventId,
    fromDeviceId: invite.organizerDeviceId,
    peerId,
    title: invite.blocked ? "" : invite.title,
    payload: { invite: inviteRecord },
    seriesPiece: !!seriesInvite,
  });
  const toGuardian = gate === "dropped" && !invite.blocked && childInviteGoesToGuardian("calendar", invite.eventId);
  return { gate, seriesInvite, toGuardian };
}
