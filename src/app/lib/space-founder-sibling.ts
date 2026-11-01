/**
 * 3278e — THE FOUNDER'S SECOND DEVICE IS NOT A SECOND FOUNDER, NOR A MEMBER.
 *
 * Since 3510ab any device of the founder runs the house: the second phone
 * issues invite codes and answers join requests while the first is off. An
 * invite code names the device that issued it, so the joiner asks that device
 * and its copy of the house pins the founder to it (1157/863: the founder is
 * the device this device asked, never the `founderId` a body names). With the
 * second phone as issuer, the joiner's copy named it founder and kept an entry
 * for it, which later syncs demoted to „Gast" — Prüf-A stood twice, and the
 * roster carried that entry on to every member, the founder's first phone too
 * (tester, 3278e).
 *
 * The house's founder device says which devices are its own: its member entry
 * carries the account-signed device list (`memberDevices`, 1221k). When the
 * device this copy pinned stands in that list, it IS the founder's — the copy
 * moves its founder to the founder device ({@link founderBehindPinnedSibling}),
 * and no member entry stands for a device of the founder's list
 * ({@link dropFounderSiblingEntries}). Nobody can claim this for a device of
 * another account: the list is signed with the founder's account key and each
 * device in it proves itself (`verifyMemberDevices`).
 *
 * 4011a: both rules run in the core (`core/src/cards/house/founder_end.rs`,
 * start module); the device list is checked there by the member devices' own
 * check with card 2's questions (`memberDevicesRules`).
 */
import type { SpaceMemberDevices } from "@/app/lib/spaces-domain";
import { memberDevicesRules } from "@/app/lib/space-member-devices";
import { houseRoles, houseRolesAsync, houseText } from "@/app/lib/core/house-core";

interface MemberLike {
  deviceId: string;
  memberDevices?: SpaceMemberDevices;
}

/**
 * The founder device behind the device this copy pinned as founder — when the
 * incoming `founderId` differs from the pin and its verified device list names
 * the pinned device. `null` otherwise (nothing to move).
 */
export async function founderBehindPinnedSibling(input: {
  spaceId: string;
  pinnedFounderId: string | undefined;
  incomingFounderId: unknown;
  incomingMembers: unknown;
  now?: number;
}): Promise<string | null> {
  return houseRolesAsync<string | null>("founderBehindPinnedSibling", {
    spaceId: houseText(input.spaceId), pinnedFounderId: houseText(input.pinnedFounderId), incomingFounderId: houseText(input.incomingFounderId),
    incomingMembers: houseText(input.incomingMembers), now: houseText(input.now),
  }, memberDevicesRules);
}

/**
 * Drops the member entries that stand for a device of the founder's own list.
 * `members` must carry verified device lists only (after `applyMemberDevices`).
 */
export function dropFounderSiblingEntries<T extends MemberLike>(members: T[], founderId: string | undefined): T[] {
  // The core answers the indices it keeps (`null` = the same list): the caller keeps its objects.
  const kept = houseRoles<number[] | null>("dropFounderSiblingEntries", { members: houseText(members), founderId: houseText(founderId) });
  return kept ? kept.map((i) => members[i]) : members;
}
