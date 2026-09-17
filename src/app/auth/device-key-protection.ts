import type { UserIdentity } from "./identity";

/**
 * Where this device's key really lies — read from the key itself, never from
 * the platform the app happens to run on (**S7**).
 *
 * The key in question is the ONE identity key of this device: it signs, and
 * with it the device proves to be one of this account's devices. It protects
 * nothing else — chats, contacts, files and whatever the lock switches cover
 * lie in the app's storage, chip or no chip.
 *
 *  - `chip-unlock`:  Android Keystore, reported STRONGBOX/TEE, generated with
 *                    `setUnlockedDeviceRequired(true)` (Android 9+).
 *  - `chip-locked`:  same, but generated without that binding (Android 7/8) —
 *                    the key signs on a locked phone too.
 *  - `chip`:         same, but the binding was never reported (key or shell
 *                    older than the field) — nothing is claimed about it.
 *  - `keystore-unconfirmed`: Android Keystore, but the level is SOFTWARE,
 *                    UNKNOWN or missing — the chip is not confirmed.
 *  - `passkey`:      WebAuthn credential; where the authenticator keeps it is
 *                    invisible to the app.
 *  - `software-android` / `software`: private key as JWK in app storage — on
 *                    the Android shell (Keystore was not used) or elsewhere.
 *
 * `null` without an identity: there is no key to describe.
 */
export type DeviceKeyProtection =
  | "chip-unlock"
  | "chip-locked"
  | "chip"
  | "keystore-unconfirmed"
  | "passkey"
  | "software-android"
  | "software";

export function deviceKeyProtection(
  identity: Pick<UserIdentity, "keyType" | "hardwareSecurityLevel" | "hardwareUnlockRequired"> | null,
  onAndroidShell: boolean,
): DeviceKeyProtection | null {
  if (!identity) return null;
  if (identity.keyType === "android-keystore") {
    const level = identity.hardwareSecurityLevel;
    if (level !== "strongbox" && level !== "tee") return "keystore-unconfirmed";
    if (identity.hardwareUnlockRequired === true) return "chip-unlock";
    if (identity.hardwareUnlockRequired === false) return "chip-locked";
    return "chip";
  }
  if (identity.keyType === "webauthn") return "passkey";
  return onAndroidShell ? "software-android" : "software";
}

/** True only where the key is confirmed to lie in the chip. */
export function isChipProtection(p: DeviceKeyProtection | null): boolean {
  return p === "chip-unlock" || p === "chip-locked" || p === "chip";
}
