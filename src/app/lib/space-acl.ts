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
 * 3510db: the house's node keeps these lists itself (it computes them from
 * the house state it holds and publishes them on its line) while it holds the
 * house's grant and is online — the server's node list says so (`is_online`,
 * read at most every ten minutes). Then the founder's device stands back; with
 * the node away or its grant gone, it publishes again.
 */
export async function nodeKeepsHouseLists(space: Space, myDeviceId: string): Promise<boolean> {
  const { houseNodeReaders, nodeListFor } = await import("@/app/lib/node-sender-keys");
  const readers = houseNodeReaders(space);
  if (!readers.length) return false;
  const nodes = await nodeListFor(space.id, myDeviceId, false);
  return !!nodes?.some((n) => readers.includes(n.id) && n.is_online === true);
}

/**
 * Publish them now, as the device that acts for the founder (3510ab: any
 * founder device, one at a time — `actsForFounder`; before, only the founder's
 * main device). `false` = not taken.
 */
export async function publishFounderAcls(space: Space, identity: UserIdentity): Promise<boolean> {
  if (!actsForFounder(space, identity)) return false;
  // 3510db: the house's node publishes them.
  if (await nodeKeepsHouseLists(space, identity.deviceId).catch(() => false)) return true;
  try {
    const auth = { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
    return await publishSpaceChannelAcl(space.id, identity.deviceId, founderAclsOf(space), Date.now(), auth);
  } catch {
    return false;
  }
}
