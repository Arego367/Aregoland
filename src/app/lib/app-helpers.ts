/**
 * Pure helpers used by App.tsx and its extracted hooks.
 * No React, no module-side-effects.
 */

import { isChildLocked } from "@/app/lib/child-lock";
import { forwardStrangerRequestToGuardians } from "@/app/lib/parent-inbox";
import { type GroupMember } from "@/app/lib/menschen-group-members";
import { deriveRoomId } from "@/app/auth/share";

export function readNotifSettings() {
  try {
    return {
      push: true,
      messages: true,
      calls: true,
      sounds: true,
      ...JSON.parse(localStorage.getItem('aregoland_notifications') ?? '{}'),
    };
  } catch {
    return { push: true, messages: true, calls: true, sounds: true };
  }
}

/** Extracts the Aregoland-ID of the peer from a Room-ID (myId:peerId, sorted). */
export function getPeerIdFromRoomId(roomId: string, myId: string | null | undefined): string | null {
  if (!myId || !roomId.includes(':')) return null;
  const parts = roomId.split(':');
  return parts.find((p) => p !== myId) ?? null;
}

/**
 * 1188: Returns per-recipient pair-room addressing for a group member list
 * (skipping the sender itself).
 */
export function buildGroupRecipients(
  myAregolandId: string,
  members: GroupMember[],
): Array<{ aregolandId: string; roomId: string }> {
  return members
    .filter((m) => m.aregolandId !== myAregolandId)
    .map((m) => ({
      aregolandId: m.aregolandId,
      roomId: deriveRoomId(myAregolandId, m.aregolandId),
    }));
}

/**
 * 4.9 Hardlock: intercepts an incoming request from a stranger when the current
 * account is a child. Returns true if the request was intercepted (caller should
 * stop processing); false means continue normal flow (adults, known senders, and
 * stranger requests the P2P/Inbox-receiver already let through with
 * unknown_policy=allow run the normal path — the entry shows up with an
 * „Unbekannt" marker in the people list, see 4.12).
 *
 * 302: The child device keeps NO local inbox. Instead it forwards the request to
 * the guardian devices over the already-authenticated inbox WebSocket (Bridge);
 * the server fans it out to all guardian devices (online WS + offline catch-up),
 * so the guardian sees it cross-device in FamilyTab and can accept/reject — on
 * whichever device. Fail-closed stays intact: without the signed guardian
 * approval (`child_contact_approved`) no contact gets through, and the stranger
 * never reaches the child.
 */
export function routeStrangerForChildLock(args: {
  senderId: string;
  senderName: string;
  myId: string;
  request:
    | { kind: 'message'; preview: string }
    | { kind: 'call'; callKind: 'audio' | 'video' };
  publicKeyJwk?: JsonWebKey;
}): boolean {
  if (!isChildLocked()) return false;
  forwardStrangerRequestToGuardians({
    fromAregolandId: args.senderId,
    fromDisplayName: args.senderName,
    fromPublicKeyJwk: args.publicKeyJwk,
    kind: args.request.kind,
    preview: args.request.kind === 'message' ? args.request.preview : undefined,
  });
  return true;
}
