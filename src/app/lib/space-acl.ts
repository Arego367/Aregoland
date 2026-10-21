/**
 * The reader lists a founder publishes for a Haus (channel ACLs, the
 * membership list `__call__`, call moderators, moderation, helpers) — one
 * signed publication; the server replaces all rows of the Haus at once.
 *
 * One place for what goes in it: the screen's effect publishes it on every
 * roster change while the Häuser are open, and a change that happens without
 * the screen (3301 U1b: a member continues under another identity) publishes
 * it right away — else the new id stays out of the Haus lines until the
 * founder next opens the Häuser.
 */

import { getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { actsForFounder } from "@/app/lib/founder-acting";
import { publishSpaceChannelAcl } from '@/app/lib/spaces-api';
import {
  computeRestrictedChannelAcls, computeCallAcl, computeCallModeratorAcl, computeModerateAcl,
  type Space,
} from '@/app/lib/spaces-domain';
import { computeHelperAcl } from '@/app/lib/space-helper';
import { roleMatrixAdminAllows } from '@/app/lib/space-role-matrix-signature';

/** The lists of one Haus as its founder publishes them. */
export function founderAclsOf(space: Space) {
  return [
    ...computeRestrictedChannelAcls(space.members, space.channels),
    computeCallAcl(space.members),
    // 202k: call moderators (role-bound call moderation).
    computeCallModeratorAcl(space.members, space.customRoles ?? []),
    // 2912am: who may set/lift soft blocks and house bans besides the founder.
    // Always sent (empty = founder alone); the server reads it fail-closed.
    computeModerateAcl(space.members, space.customRoles ?? [], roleMatrixAdminAllows(space, "moderateBlocks")),
    // 2957 B2: helper list (founder/admin devices).
    computeHelperAcl(space.members),
  ];
}

/**
 * Publish them now, as the device that acts for the founder (3510ab: any
 * founder device, one at a time — `actsForFounder`; before, only the founder's
 * main device). `false` = not taken.
 */
export async function publishFounderAcls(space: Space, identity: UserIdentity): Promise<boolean> {
  if (!actsForFounder(space, identity)) return false;
  try {
    const auth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    return await publishSpaceChannelAcl(space.id, identity.deviceId, founderAclsOf(space), Date.now(), auth);
  } catch {
    return false;
  }
}
