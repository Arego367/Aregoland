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
 * Leaf module: imports nothing from the house code but the core's door.
 */

import { getVerwalter, loadIdentity } from "@/app/auth/identity";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { childDeviceAliases } from "@/app/lib/child-device-aliases";
import { getFamilyRound } from "@/app/lib/family-round";
import { houseRights, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";

/**
 * 4010a: the rule is the core's (`core/src/cards/house/rights.rs`); what it
 * reads of this device is answered here, one fact at a time and only when
 * asked.
 */
const FACTS: HouseSyncRules = {
  me: () => loadIdentity()?.deviceId,
  aliases: (childId: string) => childDeviceAliases(childId),
  verwalter: () => getVerwalter(),
  linked: () => loadLinkedChildren().map((c) => c.childId),
  round: (childId: string) => getFamilyRound(childId)?.guardianIds ?? null,
};

/** Am I a guardian of `childId` (a linked child, by any of its devices)? */
export function isMyChild(childId: string): boolean {
  return houseRights("isMyChild", { childId: houseText(childId) }, FACTS);
}

/**
 * The guardian ids of `childId` this device can vouch for. On the child's own
 * device: its guardians. On a guardian's device: itself and the co-guardians of
 * the family round. Anywhere else: none.
 */
export function localGuardiansOfChild(childId: string): ReadonlySet<string> {
  return new Set(houseRights<string[]>("guardiansOf", { childId: houseText(childId) }, FACTS));
}

/**
 * Is this child's data this device's own to keep — I am the child, or one of
 * its guardians? A house sync from a manager who cannot see the guardian link
 * must not wipe it (`replaceConfigsForSpace` keep rule).
 */
export function isOwnChildData(childId: string): boolean {
  return houseRights("isOwnChildData", { childId: houseText(childId) }, FACTS);
}
