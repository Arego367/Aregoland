/**
 * Stand-in for `src/app/lib/learned-identity-keys.ts` in the extension (3724,
 * see README.md). The extension learns no seal keys of other devices, so a
 * parcel is sealed to the identity key it names — what the app does for a
 * device whose seal key it has not learned.
 */

export function getSealingKey(_deviceId: string, identityJwk: JsonWebKey): JsonWebKey {
  return identityJwk;
}
