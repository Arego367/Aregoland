/**
 * 2943 (C4) first-use grants — who may be trusted on a first, unbound
 * identity key. Moved out of `signal-store.ts` (3534d) so the Olm sessions
 * (`src/app/lib/olm/sessions.ts`) apply the same rule without loading the
 * libsignal chunk. Pure; `signal-store.ts` re-exports it unchanged.
 */

/** 2943 (C4): name → expiry (ms) of a first-use grant. */
export type FirstUseGrants = Map<string, number>;

/** 2943 (C4): how long a first-use grant for a live pair-room peer stands. */
export const FIRST_USE_TTL_MS = 30_000;

export function pruneFirstUse(grants: FirstUseGrants, now = Date.now()): void {
  for (const [k, until] of grants) if (until <= now) grants.delete(k);
}

/**
 * 2943 (C4): does a first-use grant cover THIS address? Only the granted
 * peer's bare name or its device-1 address (the only device id this app uses),
 * and only while the grant has not expired. Pure, for the smoke test.
 */
export function firstUseAdmits(grants: FirstUseGrants, addressOrName: string, now = Date.now()): boolean {
  const dot = addressOrName.lastIndexOf('.');
  const suffix = dot > 0 ? addressOrName.slice(dot + 1) : '';
  if (/^\d+$/.test(suffix) && suffix !== '1') return false;
  const name = addressNameOf(addressOrName);
  const until = grants.get(name);
  if (until === undefined) return false;
  if (until <= now) { grants.delete(name); return false; }
  return true;
}

/** `deviceId.1` → `deviceId` (libsignal's encoded address); a bare name stays. */
export function addressNameOf(addressOrName: string): string {
  const dot = addressOrName.lastIndexOf('.');
  return dot > 0 && /^\d+$/.test(addressOrName.slice(dot + 1)) ? addressOrName.slice(0, dot) : addressOrName;
}
