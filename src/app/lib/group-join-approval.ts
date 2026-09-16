/**
 * Guardian side of a group invitation for a child under 12 (1730).
 *
 * Mirror image of `approveSpaceJoinForChild` (1129a) with one step less: there
 * is no server endpoint. A group has no server in between (**S2**), so there is
 * nothing a server could check or create. The guardian signs with his identity
 * key and hands the yes to the hold-and-pull outbox (483h); the CHILD DEVICE
 * checks signature, guardian relationship and replay stamp itself
 * (`handleChildGroupJoinApproved`) and only then takes the held invitation in.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";
import { groupJoinDeliveryKey, sendGuardianDelivery } from "@/app/lib/guardian-delivery-outbox";
import { groupJoinApprovalSignedData } from "@/app/lib/guardian-grant-signing";

/**
 * `false` = the yes is not held on this device (full or locked storage). It may
 * still arrive from the one immediate send, but nothing would send it again —
 * the request stays in the inbox and the reason is shown there (**P16**).
 */
export async function approveGroupJoinForChild(args: {
  identity: UserIdentity;
  childId: string;
  groupId: string;
  groupName: string;
}): Promise<boolean> {
  const { identity, childId, groupId, groupName } = args;
  try {
    const ts = new Date().toISOString();
    const sig = await signData(getSigningKey(identity), groupJoinApprovalSignedData(childId, groupId, ts));
    const held = sendGuardianDelivery(childId, groupJoinDeliveryKey(groupId), {
      type: "child_group_join_approved",
      parent_id: identity.deviceId,
      child_id: childId,
      group_id: groupId,
      // 467: the guardian key travels along (self-certifying against
      // parent_id) — the child often does not have the guardian as a contact.
      parent_public_key_jwk: identity.publicKeyJwk,
      signature: sig,
      timestamp: ts,
    });
    if (!held) return false;
    // 1375h/i: own history; the child writes its entry from the signed yes it
    // receives and checks anyway. The group name stays here only.
    noteGuardianAction(identity, childId, "group_join_approval", "approve_group_join", {
      detail: groupName || "",
      signedTimestamp: ts,
    });
    return true;
  } catch {
    return false;
  }
}
