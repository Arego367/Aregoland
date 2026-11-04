/**
 * The pair rooms a group needs on this device (1188, 2943dp).
 *
 * A group message goes out as one `group_msg` per member over the pair room
 * with that member, so each member's room has to stand for messages to arrive
 * live. One rule for both places that open them: the cold start
 * (`BackgroundPiece`, every group chat) and the group-members watch next to it
 * (a group that arrives or grows while the app runs). Before 2943dp only the
 * start opened them — two members who are no contacts of each other got their
 * group messages only after a reload.
 *
 * Not for a group whose membership ended here: nothing comes from it any more.
 */

import { houseSyncValue, houseText } from "@/app/lib/core/house-core";
import { isGroupId, loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";

export function groupMemberRoomIds(groupId: string, myDeviceId: string): string[] {
  if (!isGroupId(groupId) || !myDeviceId) return [];
  if (loadGroupMeta(groupId)?.membershipEndedAt) return [];
  return memberRoomIdsOf(loadGroupMembers(groupId), myDeviceId);
}

/**
 * The pair room with each other member of the list, once each, in list order
 * (`deriveRoomId`'s `[a, b].sort().join(":")`). Runs in the core since 4013a
 * (`core/src/cards/house/sync/rooms.rs`).
 */
export function memberRoomIdsOf(members: ReadonlyArray<{ deviceId?: string } | null | undefined>, myDeviceId: string): string[] {
  return houseSyncValue<string[]>("memberRoomIdsOf", { members: houseText(members), myDeviceId: houseText(myDeviceId) });
}
