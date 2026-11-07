/**
 * 2945t/2945ai — THE rule: does a stored house fail this device's FSK? Kept
 * apart from `space-fsk-load.ts` (which purges and pulls the whole purge chain
 * in) so the people list (`menschen-rooms.ts`, 2943ae) can ask the very same
 * question without loading it. The reasoning stands in `space-fsk-load.ts`.
 */
import { loadFsk } from "@/app/auth/fsk";
import { loadFskLevel } from "@/app/lib/child-lock";
import type { Space, MemberDeviceRef } from "@/app/lib/spaces-domain";
import { getAccountRoster } from "@/app/lib/account-devices";
import { hausDeviceId } from "@/app/lib/identities/haus-identity";
import { houseRoles, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4016g: the rule runs on the core (`core/src/cards/house/space_fsk.rs`, card 6
// 6.141 part 9g); the account's other devices and the device a house knows me
// as are asked of the web.

/** What the rule reads of a house — a member only as far as its devices go. */
export type FskSpace = Partial<Pick<Space, "fsk" | "fskLevels" | "visibility">> & {
  members?: readonly MemberDeviceRef[];
  /** 3301 (H1): with the id, „mine" also counts the identity this Haus knows me as. */
  id?: string;
};

/** What the rule asks: this account's other devices (an unreadable roster: none), the device a house knows me as. */
export const FSK_RULES: HouseSyncRules = {
  accountDevices: () => {
    try {
      return getAccountRoster().map((d) => d?.deviceId).filter((id): id is string => !!id);
    } catch {
      return [];
    }
  },
  hausDevice: (spaceId: string) => hausDeviceId(spaceId),
};

/** This device's own level, or null when it is not known. */
export function ownFskLevel(): number | null {
  const level = loadFsk()?.level;
  // 2943cx: known → the stricter of the stored level and the last server answer (D8).
  return typeof level === "number" ? loadFskLevel() : null;
}

/**
 * Does a stored house fail this device's FSK? A member's house never does —
 * "mine" is this device, every device of the own account it knows, and the
 * identity the house knows me as.
 */
export function storedSpaceFailsOwnFsk(
  space: FskSpace,
  myDeviceId: string | null | undefined,
  ownLevel: number | null,
): boolean {
  return houseRoles<boolean>("storedSpaceFailsOwnFsk", { space: T(space), myDeviceId: T(myDeviceId), ownLevel: T(ownLevel) }, FSK_RULES);
}
