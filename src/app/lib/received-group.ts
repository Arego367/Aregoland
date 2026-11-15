/**
 * 4699n (ceo, finding 4699m): the Kreis group an invitation or a task was
 * made in travels with it (`calendar_invite.groupId`, `task_invite.task.groupId`)
 * so the receiver's group shows it by its group id (card 0.1.121 „Not mixed",
 * 0.1.119). It is kept only where it means something here: the group stands
 * on this device, I am still in it, and its sender is one of its members.
 * Otherwise the field is dropped — the item stays an own one, as before.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { loadPersistedChats } from "@/app/lib/chats";
import { currentGroupId } from "@/app/lib/group-move";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { isSenderAccountProven } from "@/app/lib/task-invitations";

/** The group id to keep on a received item, or `undefined`. */
export function receivedGroupId(groupId: unknown, senderDeviceId: string | null | undefined): string | undefined {
  if (typeof groupId !== "string" || !groupId || !senderDeviceId) return undefined;
  const gid = currentGroupId(groupId);
  // The facts are read here; whether they keep the group is the core's rule
  // (card 11 part `round`, `keepGroup`).
  const known = loadPersistedChats().some((c) => c.isGroup && c.id === gid);
  const ended = known && groupMembershipEnded(gid);
  const member = known && loadGroupMembers(gid).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
  return queryCard<boolean>(CoreCard.Circle, { round: { q: "keepGroup", known, ended, member } }) ? gid : undefined;
}
