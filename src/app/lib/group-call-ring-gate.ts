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
 */
import { isBlocked } from "@/app/auth/contacts";
import { isGroupId, loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { groupRemovedByMe } from "@/app/lib/group-removal";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { isUnknownSender } from "@/app/lib/menschen-unknown";
import { ownDeviceIds } from "@/app/lib/tasks";

/**
 * The group is really mine on this side: it stands here, my membership has
 * not ended, I removed nothing — and I founded it or its founder is my contact.
 */
export function groupCountsAsMine(groupId: string, myDeviceId: string): boolean {
  if (!groupId || !myDeviceId || !isGroupId(groupId)) return false;
  if (!loadGroupMeta(groupId) || groupRemovedByMe(groupId)) return false;
  if (groupMembershipEnded(groupId, myDeviceId)) return false;
  const own = ownDeviceIds();
  own.add(myDeviceId);
  const members = loadGroupMembers(groupId);
  if (!members.some((m) => own.has(m.deviceId))) return false;
  // 3509s: a contact brought me in — kept across an owner handover.
  if (loadGroupMeta(groupId)?.arrival?.byContact === true) return true;
  const owners = members.filter((m) => m.role === "owner");
  return owners.some((o) => own.has(o.deviceId) || !isUnknownSender(o.deviceId, myDeviceId));
}

/**
 * A ring from `peerId` (the transport peer, already bound to the claimed
 * sender) naming `groupId` passes: never from a blocked person, only for a
 * group that is really mine, only from a member of exactly that group.
 */
export function groupRingAllowedFrom(groupId: unknown, peerId: string, myDeviceId: string): boolean {
  if (typeof groupId !== "string" || !peerId || isBlocked(peerId)) return false;
  if (!groupCountsAsMine(groupId, myDeviceId)) return false;
  return loadGroupMembers(groupId).some((m) => m.deviceId === peerId || isSenderAccountProven(m.deviceId, peerId));
}
