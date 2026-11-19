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
 *
 * Since 4460b the decision is card 5's in the core (part `invitations`,
 * question `gate`); the three things it asks stay on the web, so the core
 * names each next one until it is done. What would be stored goes into the
 * consent gate's `payload` here — the core never sees it.
 */
import { childInviteGoesToGuardian, gateIncomingShare, type GateResult } from "@/app/lib/share-consent";
import { seriesInvitationOf, type ReceivedInvitation } from "@/app/lib/calendar-invitations";
import { askDay } from "@/app/lib/day-core";

type GateStep =
  | { ask: "series"; splitFrom: string | undefined; peerId: string | null }
  | { ask: "share"; share: Parameters<typeof gateIncomingShare>[0] }
  | { ask: "guardian"; kind: "calendar"; objectId: string }
  | { done: { toGuardian: boolean } };

export function decideCalendarInviteGate(args: {
  invite: { eventId: string; organizerDeviceId: string; title: string; blocked?: boolean; splitFrom?: string };
  peerId: string | null;
  /** The invitation already stored under this event id, if any. */
  existingInvite: ReceivedInvitation | undefined;
  /** What would be stored — the payload a parked question carries. */
  inviteRecord: unknown;
}): { gate: GateResult; seriesInvite: ReceivedInvitation | undefined; toGuardian: boolean } {
  const { invite, peerId, existingInvite, inviteRecord } = args;
  const facts: { series?: ReceivedInvitation | undefined; gate?: GateResult; guardian?: boolean } = {};
  for (let round = 0; round < 4; round++) {
    const s = askDay<GateStep>("invitations", "gate", { invite, peerId, existing: existingInvite, facts });
    if ("done" in s) return { gate: facts.gate as GateResult, seriesInvite: facts.series, toGuardian: s.done.toGuardian };
    if (s.ask === "series") facts.series = seriesInvitationOf(s.splitFrom, s.peerId);
    else if (s.ask === "share") facts.gate = gateIncomingShare({ ...s.share, payload: { invite: inviteRecord } });
    else facts.guardian = childInviteGoesToGuardian(s.kind, s.objectId);
  }
  throw new Error("calendar invite gate: asked again what it was told");
}
