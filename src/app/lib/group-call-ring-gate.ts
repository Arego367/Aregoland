/**
 * 3509g/3509l: who may ring me with a GROUP call — the group's own scope.
 *
 * Aras (3509F, 3509K): in a group call every member rings, like a contact —
 * whoever is in the group together with me counts as a contact FOR THE GROUP
 * CALL. The remedy for unwanted ringing is on my side: mute the group's chat
 * (the ring then comes silent) or leave the group.
 *
 * The scopes stay apart. This answers only for `group_call_ring` naming a
 * group; a direct 1:1 call keeps the contact gate (`shouldDropIncomingFrom`),
 * and a house guest ring keeps the house's rules — neither reads this.
 *
 * WHY NOT „co-member of any group" (1785, the rule this replaces): the group
 * mirror is built from the sender's own group message, and for an adult a
 * group comes into being on the first valid announce — there is no „accept".
 * A stranger who knew only my Arego-ID founded a real, signed group, wrote me
 * in and rang (1781d, **S13**, **S17**). So a group counts only where it is
 * really mine: I founded it, or its founder (the one who brought me in — only
 * the owner may announce) is my contact. A stranger's own group fails that,
 * the ring stays out. CEO 3509s (option A + record): how the group came to me
 * is recorded once on arrival (`GroupMeta.arrival`) — a group a contact
 * brought me into keeps counting after an owner handover to a non-contact.
 *
 * Since 4014a both rules are the core's (`core/src/cards/house/call_ring.rs`);
 * this file gathers the facts.
 */
import { isBlocked } from "@/app/auth/contacts";
import { loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { groupRemovedByMe } from "@/app/lib/group-removal";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { isUnknownSender } from "@/app/lib/menschen-unknown";
import { ownDeviceIds } from "@/app/lib/tasks";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

/**
 * What the gate reads besides the group id and the devices (4014a): the
 * group's meta and members as the store holds them, this account's own
 * devices, and what other cards answer — blocked (card 4), removed by me (the
 * removal tombstone), my membership ended, an unknown sender (card 4's
 * contact rule), the transport peer proven to be a member's account.
 */
export interface RingGateFacts {
  meta: unknown;
  members: unknown;
  own: string[];
  blocked: (id: string) => boolean;
  removed: (groupId: string) => boolean;
  ended: (groupId: string, me: string) => boolean;
  unknown: (id: string, me: string) => boolean;
  accountProven: (memberId: string, peerId: string) => boolean;
}

function facts(groupId: unknown): RingGateFacts {
  const here = typeof groupId === "string" && groupId !== "";
  return {
    meta: here ? loadGroupMeta(groupId) : undefined,
    members: here ? loadGroupMembers(groupId) : undefined,
    own: [...ownDeviceIds()],
    blocked: (id) => isBlocked(id),
    removed: (g) => groupRemovedByMe(g),
    ended: (g, me) => groupMembershipEnded(g, me),
    unknown: (id, me) => isUnknownSender(id, me),
    accountProven: (m, peer) => isSenderAccountProven(m, peer),
  };
}

// 4014a (N2, 3642s): both rules run in the core (`core/src/cards/house/call_ring.rs`,
// part `roles` of the start module); the group's meta and members and the own
// devices are handed in, what other cards answer is asked as rules.
const T = houseText;

function rules(f: RingGateFacts) {
  return {
    blocked: (id: string) => f.blocked(id),
    removed: (g: string) => f.removed(g),
    ended: (g: string, me: string) => f.ended(g, me),
    unknown: (id: string, me: string) => f.unknown(id, me),
    accountProven: (m: string, peer: string) => f.accountProven(m, peer),
  };
}

function handedIn(f: RingGateFacts): Record<string, string | undefined> {
  return { meta: T(f.meta), members: T(f.members), own: T(f.own) };
}

/** {@link groupNotMineReason} over the facts handed in (the vectors' seam). */
export function groupNotMineReasonFrom(groupId: string, myDeviceId: string, f: RingGateFacts): string | null {
  return houseRoles<string | null>("groupNotMineReason", { groupId: T(groupId), myDeviceId: T(myDeviceId), ...handedIn(f) }, rules(f));
}

/**
 * Why a group is NOT really mine on this side — `null` when it is: it stands
 * here, my membership has not ended, I removed nothing — and I founded it, a
 * contact brought me in, or its founder is my contact. The reason is for the
 * call diagnostics only (3509ao), never shown to a caller.
 */
export function groupNotMineReason(groupId: string, myDeviceId: string): string | null {
  return groupNotMineReasonFrom(groupId, myDeviceId, facts(groupId));
}

/** The group is really mine on this side (see {@link groupNotMineReason}). */
export function groupCountsAsMine(groupId: string, myDeviceId: string): boolean {
  return groupNotMineReason(groupId, myDeviceId) === null;
}

/** {@link groupRingRefusal} over the facts handed in (the vectors' seam). */
export function groupRingRefusalFrom(groupId: unknown, peerId: string, myDeviceId: string, f: RingGateFacts): string | null {
  return houseRoles<string | null>("groupRingRefusal", { groupId: T(groupId), peerId: T(peerId), myDeviceId: T(myDeviceId), ...handedIn(f) }, rules(f));
}

/**
 * Why a ring from `peerId` (the transport peer, already bound to the claimed
 * sender) naming `groupId` does NOT pass — `null` when it does: never from a
 * blocked person, only for a group that is really mine, only from a member of
 * exactly that group.
 */
export function groupRingRefusal(groupId: unknown, peerId: string, myDeviceId: string): string | null {
  return groupRingRefusalFrom(groupId, peerId, myDeviceId, facts(groupId));
}

/** A ring from `peerId` naming `groupId` passes (see {@link groupRingRefusal}). */
export function groupRingAllowedFrom(groupId: unknown, peerId: string, myDeviceId: string): boolean {
  return groupRingRefusal(groupId, peerId, myDeviceId) === null;
}
