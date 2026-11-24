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
import type { Space } from '@/app/lib/spaces-domain';
import { roleMatrixAdminAllows, type RoleMatrixAdminFlag } from '@/app/lib/space-role-matrix-signature';
import { houseRights, houseRoles, houseText } from '@/app/lib/core/house-core';

/**
 * The lists of one Haus as its founder publishes them: each restricted
 * channel's readers, the call's members, its moderators (202k), who may set
 * and lift soft blocks and house bans besides the founder (2912am — always
 * sent, empty = the founder alone; the server reads it fail-closed) and the
 * helper devices (2957 B2). 4010a: made by the core
 * (`core/src/cards/house/rights.rs`); the role matrix's admin switch is asked
 * here.
 */
export function founderAclsOf(space: Space): { channel_id: string; reader_ids: string[] }[] {
  return houseRights('founderAcls', { space: houseText(space) }, {
    adminAllows: (flag: RoleMatrixAdminFlag) => roleMatrixAdminAllows(space, flag),
  });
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
  // 5202az: the rule is the core's (`houseListsKeptBy`, rigged_rules.rs) — without
  // a granted reader it answers at once and the list is not asked for.
  const first = houseRoles<boolean | null>("houseListsKeptBy", { readers: houseText(readers), asked: "false" });
  if (first !== null) return first;
  const nodes = await nodeListFor(space.id, myDeviceId, false);
  return houseRoles<boolean>("houseListsKeptBy", { readers: houseText(readers), nodes: houseText(nodes), asked: "true" });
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
