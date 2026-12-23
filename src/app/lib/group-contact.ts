/**
 * Aregoland — a contact out of a shared group (cards 4.15, 4.29, 4.30; 6660).
 *
 * Two sides of rule 277 „a group member is not a stranger":
 *
 *  - {@link groupContactWay}: what the member window offers for a member —
 *    add them, ask my guardians, the wall, or nothing. From 12 on the request
 *    goes out directly; the in-person rule of short code and link
 *    (`isInPersonContactOnly`) does not apply to this way in.
 *  - {@link sharesGroupWith}: does the sender of a contact request stand in a
 *    group with me? Answered from this device's own member lists, never from
 *    the frame: the sender claims nothing, and the server learns nothing.
 */

import { getVerwalter, type UserIdentity } from "@/app/auth/identity";
import { isAccountUnverified, isChildLocked, isContactVerwalterApproved } from "@/app/lib/child-lock";
import { isProvenKinship } from "@/app/lib/group-actor-proof";
import { isVouchedGroupCoMember, listGroupIds, loadGroupMembers } from "@/app/lib/menschen-group-members";
import { isUnknownSender } from "@/app/lib/menschen-unknown";

export type GroupContactWay =
  /** Already my contact, or nobody of this device may speak in the group: no button. */
  | "none"
  /** „Einfügen": the request goes to the member. */
  | "request"
  /** Below 12: the question goes to my guardians, nothing to the member. */
  | "ask"
  /** Level 0 without proof, or a locked child without any guardian to ask. */
  | "wall";

/** The rule alone, over its facts (also asked by the scenario `connection.group-contact`). */
export function groupContactWayOf(f: {
  speaks: boolean; contact: boolean; locked: boolean; guardians: number; unverified: boolean; approved: boolean;
}): GroupContactWay {
  if (!f.speaks || f.contact) return "none";
  if (f.locked) return f.guardians > 0 ? "ask" : "wall";
  return f.unverified && !f.approved ? "wall" : "request";
}

/** `me`: the own identity the group knows (`kreisIdentity`), null when its keys are not on this device. */
export function groupContactWay(me: UserIdentity | null, memberDeviceId: string): GroupContactWay {
  return groupContactWayOf({
    speaks: !!me,
    contact: !!me && !isUnknownSender(memberDeviceId, me.deviceId),
    locked: isChildLocked(),
    guardians: getVerwalter().length,
    unverified: isAccountUnverified(),
    approved: isContactVerwalterApproved(memberDeviceId),
  });
}

/**
 * Does `senderId` stand in a group with me, as the identity `myDeviceId` the
 * request was sent to? Only a vouched list counts ({@link isVouchedGroupCoMember}:
 * I am still in it, and I know its owner or a contact brought me in) — a group
 * a stranger put me into is no way around the switch. A list names one device
 * per person, so a proven second device of a member counts as that member.
 */
export function sharesGroupWith(senderId: string, myDeviceId: string): boolean {
  if (!senderId || !myDeviceId) return false;
  const checks = {
    isMine: (id: string) => id === myDeviceId || isProvenKinship(id, myDeviceId),
    isKnown: (id: string) => !isUnknownSender(id, myDeviceId),
  };
  if (isVouchedGroupCoMember(senderId, checks)) return true;
  return groupMemberIds().some((id) => id !== senderId && isProvenKinship(id, senderId) && isVouchedGroupCoMember(id, checks));
}

function groupMemberIds(): string[] {
  return [...new Set(listGroupIds().flatMap((g) => loadGroupMembers(g).map((m) => m.deviceId)))];
}
