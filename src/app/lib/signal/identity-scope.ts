/**
 * 3277: whose Signal store is in use.
 *
 * Every identity on a device has its OWN Signal store (identity key pair,
 * registration id, pre-keys, sessions, trust store) and its own key-manager
 * meta. Until 3277 there was one `aregoland-signal` per device: a profile switch
 * only swapped localStorage, so every separated profile published the same
 * `signalIdentityKey` and registration id in its bundle — anyone talking to two
 * profiles could link them.
 *
 * The scope is an identity id, not a „profile": the main identity is `null` and
 * keeps the database names it always had (existing devices keep their key and
 * sessions); every other identity gets `<base>.<identityId>`. Today the only
 * other identities are separated profiles, whose id is the profile id (stable
 * across a device link, unlike the device id — see 2958in).
 *
 * Learned peer bundles (`aregoland-signal-peer-bundles`) stay one per device:
 * they are other people's account-signed public bundles, the same for every
 * identity that reads them, and say nothing about who reads them.
 *
 * Kept light (only the key store) — the boot loader (storage-mirror-boot.ts)
 * reads it before the app code runs.
 */

import { readLocal } from '@/app/lib/local-store';

/** Database of the Signal store (identity, pre-keys, sessions, trust store). */
export const SIGNAL_STORE_DB = 'aregoland-signal';
/** Database of the key-manager meta (signed pre-key rotation, cached bundle). */
export const SIGNAL_META_DB = 'aregoland-signal-meta';
/** 3534d: database of the Olm state (account, sessions, bound keys) — same scope rule. */
export const OLM_STORE_DB = 'aregoland-olm';

// Declared in profiles.ts, whose imports this module must not pull into the
// boot loader — read by name.
const ACTIVE_PROFILE_ID = 'aregoland_active_profile_id';
const PROFILES = 'aregoland_profiles';
const PROFILE_SELF_META = 'aregoland_profile_self_meta';

/** `null` = the main identity (the names it always had); otherwise the identity's own database. */
export function signalDbName(base: string, identityId: string | null): string {
  return identityId ? `${base}.${identityId}` : base;
}

/** The identity id behind `<base>.<identityId>`, `null` for the main name, `undefined` for another database. */
export function signalDbIdentity(base: string, dbName: string): string | null | undefined {
  if (dbName === base) return null;
  return dbName.startsWith(`${base}.`) && dbName.length > base.length + 1 ? dbName.slice(base.length + 1) : undefined;
}

function separatedIn(raw: string | null, id: string): boolean | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    const own = rows.find((p) => (p as { id?: unknown } | null)?.id === id) as { isSeparated?: unknown } | undefined;
    return own ? own.isSeparated === true : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The identity whose Signal store this page uses: the active profile's id when
 * it is a separated profile, otherwise `null` (the main identity). When the
 * profile list is lost, the profile's own copy of its row (2941e) decides — a
 * separated profile must never fall back onto the main identity's key.
 */
export function activeSignalIdentityId(): string | null {
  try {
    const active = readLocal(ACTIVE_PROFILE_ID);
    if (!active) return null;
    const separated =
      separatedIn(readLocal(PROFILES), active) ??
      separatedIn(readLocal(PROFILE_SELF_META), active);
    return separated ? active : null;
  } catch {
    return null;
  }
}
