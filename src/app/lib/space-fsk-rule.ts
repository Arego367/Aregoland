/**
 * 2945t/2945ai — THE rule: does a stored house fail this device's FSK? Kept
 * apart from `space-fsk-load.ts` (which purges and pulls the whole purge chain
 * in) so the people list (`menschen-rooms.ts`, 2943ae) can ask the very same
 * question without loading it. The reasoning stands in `space-fsk-load.ts`.
 */
import { loadFsk, fskLevelAllowed } from "@/app/auth/fsk";
import { loadFskLevel } from "@/app/lib/child-lock";
import { spaceFskLevels, memberHasDevice, type Space, type MemberDeviceRef } from "@/app/lib/spaces-domain";
import { getAccountRoster } from "@/app/lib/account-devices";
import { hausDeviceId } from "@/app/lib/identities/haus-identity";

/** What the rule reads of a house — a member only as far as its devices go. */
export type FskSpace = Partial<Pick<Space, "fsk" | "fskLevels" | "visibility">> & {
  members?: readonly MemberDeviceRef[];
  /** 3301 (H1): with the id, „mine" also counts the identity this Haus knows me as. */
  id?: string;
};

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
  // 2943cx: known → the stricter of the stored level and the last server answer (D8).
  return typeof level === "number" ? loadFskLevel() : null;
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
  // 3301 (H1): a house I am in under a profile is mine too.
  const asHaus = space.id ? hausDeviceId(space.id) : null;
  if (asHaus) mine.add(asHaus);
  if ((space.members ?? []).some(m => [...mine].some(id => memberHasDevice(m, id)))) return false;
  return !fskLevelAllowed(spaceFskLevels({ fsk: space.fsk ?? 18, fskLevels: space.fskLevels }), ownLevel);
}
