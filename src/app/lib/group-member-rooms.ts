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

import { deriveRoomId } from "@/app/auth/share";
import { isGroupId, loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";

export function groupMemberRoomIds(groupId: string, myDeviceId: string): string[] {
  if (!isGroupId(groupId) || !myDeviceId) return [];
  if (loadGroupMeta(groupId)?.membershipEndedAt) return [];
  const rooms: string[] = [];
  for (const m of loadGroupMembers(groupId)) {
    if (!m?.deviceId || m.deviceId === myDeviceId) continue;
    const room = deriveRoomId(myDeviceId, m.deviceId);
    if (!rooms.includes(room)) rooms.push(room);
  }
  return rooms;
}
