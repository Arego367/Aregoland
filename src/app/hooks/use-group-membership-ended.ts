import { useEffect, useState } from "react";
import { subscribeGroupMembersChanged } from "@/app/lib/menschen-group-members";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";

/**
 * Am I no longer a member of this group (`0 App Module.md` 0.1.78)? Live: the
 * state arrives from outside while the person may already be on the screen,
 * and it goes again when they are taken back in. `null` = not a group.
 */
export function useGroupMembershipEnded(groupId: string | null, myDeviceId?: string): boolean {
  const [ended, setEnded] = useState(() => (groupId ? groupMembershipEnded(groupId, myDeviceId) : false));
  useEffect(() => {
    if (!groupId) { setEnded(false); return; }
    setEnded(groupMembershipEnded(groupId, myDeviceId));
    return subscribeGroupMembersChanged((id) => {
      if (id === groupId || id === null) setEnded(groupMembershipEnded(groupId, myDeviceId));
    });
  }, [groupId, myDeviceId]);
  return ended;
}
