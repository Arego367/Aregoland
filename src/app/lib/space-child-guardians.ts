/**
 * 3404: Who are the guardians of a child — as far as THIS device knows.
 *
 * A house does not carry guardian links: the roster knows that a member is a
 * child (`is_child`), never whose child. Only two devices know it — the child's
 * own (`getVerwalter`) and a guardian's (`linked_children`, the family round
 * with the co-guardians). The house send filters for child data
 * (`filterChildConfigsForRecipient`, the reward ledger in the roster) ask here,
 * so a child's data reaches a guardian only from a device that can tell he is
 * one. A device that knows nothing (a teacher, a plain member) answers with an
 * empty set: it never guesses a guardian.
 *
 * The reward system asks the same (`room-tasks.ts`): only a child's own device
 * and its guardians' devices know that a member is a child, so only they award
 * and show points.
 *
 * Leaf module: reads only its own storage, imports nothing from the house code.
 */

import { getVerwalter, loadIdentity } from "@/app/auth/identity";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { childDeviceAliases } from "@/app/lib/child-device-aliases";
import { getFamilyRound } from "@/app/lib/family-round";

function childIdsOf(childId: string): Set<string> {
  return new Set([childId, ...childDeviceAliases(childId)]);
}

/** Is `childId` this device's own account (I am the child)? */
function isMe(childId: string, myId: string | undefined): boolean {
  return !!myId && childIdsOf(childId).has(myId);
}

/** Am I a guardian of `childId` (a linked child, by any of its devices)? */
export function isMyChild(childId: string): boolean {
  const ids = childIdsOf(childId);
  return loadLinkedChildren().some((c) => ids.has(c.childId));
}

/**
 * The guardian ids of `childId` this device can vouch for. On the child's own
 * device: its guardians. On a guardian's device: itself and the co-guardians of
 * the family round. Anywhere else: none.
 */
export function localGuardiansOfChild(childId: string): ReadonlySet<string> {
  if (!childId) return new Set();
  const myId = loadIdentity()?.deviceId;
  if (isMe(childId, myId)) return new Set(getVerwalter());
  if (!isMyChild(childId)) return new Set();
  const out = new Set<string>(getFamilyRound(childId)?.guardianIds ?? []);
  if (myId) out.add(myId);
  return out;
}

/**
 * Is this child's data this device's own to keep — I am the child, or one of
 * its guardians? A house sync from a manager who cannot see the guardian link
 * must not wipe it (`replaceConfigsForSpace` keep rule).
 */
export function isOwnChildData(childId: string): boolean {
  if (!childId) return false;
  return isMe(childId, loadIdentity()?.deviceId) || isMyChild(childId);
}
