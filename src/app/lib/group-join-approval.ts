/**
 * Guardian side of a group invitation for a child under 12, and of a group
 * such a child wants to create (1730).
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
import { groupCreateDeliveryKey, groupJoinDeliveryKey, sendGuardianDelivery } from "@/app/lib/guardian-delivery-outbox";
import { groupCreateApprovalSignedData, groupJoinApprovalSignedData } from "@/app/lib/guardian-grant-signing";
import { groupCreationDigest } from "@/app/lib/group-guardian-admission";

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

/**
 * 1730o — The guardian's yes to a group his child wants to CREATE. Same path as
 * the yes to an invitation above, one field more: the digest over the name and
 * the members he was shown (`groupCreationDigest`), computed HERE from the list
 * in his inbox. The child creates only when its own wish gives the same digest —
 * a yes to one list never creates another.
 *
 * `false` = not held on this device; the entry stays in the inbox with its
 * reason (**P16**).
 */
export async function approveGroupCreateForChild(args: {
  identity: UserIdentity;
  childId: string;
  requestId: string;
  groupName: string;
  memberIds: ReadonlyArray<string>;
}): Promise<boolean> {
  const { identity, childId, requestId, groupName, memberIds } = args;
  try {
    const ts = new Date().toISOString();
    const digest = await groupCreationDigest(groupName, memberIds);
    const sig = await signData(getSigningKey(identity), groupCreateApprovalSignedData(childId, requestId, digest, ts));
    const held = sendGuardianDelivery(childId, groupCreateDeliveryKey(requestId), {
      type: "child_group_create_approved",
      parent_id: identity.deviceId,
      child_id: childId,
      request_id: requestId,
      content_digest: digest,
      parent_public_key_jwk: identity.publicKeyJwk,
      signature: sig,
      timestamp: ts,
    });
    if (!held) return false;
    noteGuardianAction(identity, childId, "group_create_approval", "approve_group_create", {
      detail: groupName || "",
      signedTimestamp: ts,
    });
    return true;
  } catch {
    return false;
  }
}
