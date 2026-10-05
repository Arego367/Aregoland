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
import { loadFsk, fskLevelAllowed } from "@/app/auth/fsk";
import { loadSpaces, spaceFskLevels, memberHasDevice, type Space } from "@/app/lib/spaces-domain";
import { purgeSpaceData } from "@/app/lib/space-purge";
import { getAccountRoster } from "@/app/lib/account-devices";

type FskSpace = Partial<Pick<Space, "fsk" | "fskLevels" | "members" | "visibility">>;

/** This device plus every device of the own account this device knows. */
function ownAccountIds(myDeviceId: string): Set<string> {
  const ids = new Set<string>([myDeviceId]);
  try {
    for (const d of getAccountRoster()) if (d?.deviceId) ids.add(d.deviceId);
  } catch { /* an unreadable roster leaves this device alone */ }
  return ids;
}

/** This device's own level, or null when it is not known. */
export function ownFskLevel(): number | null {
  const level = loadFsk()?.level;
  return typeof level === "number" ? level : null;
}

/** Does a stored house fail this device's FSK? A member's house never does. */
export function storedSpaceFailsOwnFsk(
  space: FskSpace,
  myDeviceId: string | null | undefined,
  ownLevel: number | null,
): boolean {
  if (ownLevel === null || !myDeviceId) return false;
  if ((space.visibility ?? "private") !== "public") return false;
  const mine = ownAccountIds(myDeviceId);
  if ((space.members ?? []).some(m => [...mine].some(id => memberHasDevice(m, id)))) return false;
  return !fskLevelAllowed(spaceFskLevels({ fsk: space.fsk ?? 18, fskLevels: space.fskLevels }), ownLevel);
}

/**
 * Removes every stored non-member public house this device's FSK does not admit,
 * with all its data.
 * Returns the removed house ids.
 */
export async function purgeSpacesAboveOwnFsk(myDeviceId: string | null | undefined): Promise<string[]> {
  const ownLevel = ownFskLevel();
  if (ownLevel === null || !myDeviceId) return [];
  const failing = loadSpaces().filter(s => storedSpaceFailsOwnFsk(s, myDeviceId, ownLevel));
  for (const space of failing) {
    await purgeSpaceData(space.id, { space, keepDeletedMarker: false });
  }
  return failing.map(s => s.id);
}
