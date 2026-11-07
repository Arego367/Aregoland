/**
 * 2945t — a house above this device's FSK is not even loaded — unless I am
 * in it.
 *
 * Aras (2943s): content marked for a higher FSK must not be LOADED on a
 * lower-FSK device, not only hidden. Aras (2943af) then drew the line: that
 * means APP content, not house content. A child that came into a higher
 * house through its guardian stays there ("dann so ist das"); what must hold
 * is that it cannot FIND such a house itself. So (2945ai):
 * - A house I am a MEMBER of stays, whatever its level — the server does not
 *   cut it either (`spaceFskDenial` asks only where someone wants in).
 * - A house I am NOT a member of (a public house kept from the search): the
 *   whole set counts, as the search filter always did — it is not loaded.
 *
 * Without a known own level nothing is dropped — an unreadable FSK record
 * must not wipe the house list.
 *
 * "I" is the ACCOUNT, not this device (2945at): a second device can hold a
 * house through own-device sync before its id stands in the roster's signed
 * device list (1221). Any roster member that is one of my account's devices
 * makes the house mine. And only a PUBLIC house is ever dropped — a private
 * house cannot be found, so one that sits here without a recognisable
 * membership is a case of unclear membership, not of a found house.
 */
import { loadSpaces } from "@/app/lib/spaces-domain";
import { purgeSpaceData } from "@/app/lib/space-purge";
// 2943ae: the rule itself lives in `space-fsk-rule.ts`, so the people list can
// ask the same question without loading the purge chain. One rule, two readers.
import { FSK_RULES, ownFskLevel, storedSpaceFailsOwnFsk } from "@/app/lib/space-fsk-rule";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";

export { ownFskLevel, storedSpaceFailsOwnFsk };

/**
 * Removes every stored non-member public house this device's FSK does not admit,
 * with all its data.
 * Returns the removed house ids.
 */
export async function purgeSpacesAboveOwnFsk(myDeviceId: string | null | undefined): Promise<string[]> {
  const ownLevel = ownFskLevel();
  if (ownLevel === null || !myDeviceId) return [];
  // 4016g: the choice runs on the core (`spacesAboveOwnFsk`, the positions in the stored list).
  const all = loadSpaces();
  const failing = houseRoles<number[]>("spacesAboveOwnFsk", { myDeviceId: T(myDeviceId), ownLevel: T(ownLevel) }, FSK_RULES).map((i) => all[i]);
  for (const space of failing) {
    await purgeSpaceData(space.id, { space, keepDeletedMarker: false });
  }
  return failing.map(s => s.id);
}
