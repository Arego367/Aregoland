/**
 * 3301 (F3): the keys of an own identity on THIS device, in a store of their own.
 *
 * Until 3301 a separated profile's key pair, anchor and account secret lay only
 * in its namespace — the plain keys while it was active, `__p_<id>__…` while it
 * was put away (`profiles.ts`). Nothing could reach them without switching.
 * Bringing the identity onto another own device needs exactly that: this device
 * signs the other one into the identity's cluster with the identity's key and
 * hands it the identity's account secret (`identity-join.ts`), whichever profile
 * is active here.
 *
 * One entry per identity, keyed by the identity id; the main identity has none
 * (it keeps the plain keys it always had). The private key never leaves the
 * device (Leitbild „Der Schlüssel bleibt auf dem Gerät"): every own device makes
 * its own key per identity. The account secret is the identity's, the same on
 * all its devices; it travels only sealed to one device (never over a pot).
 */

import { dropLocal, localKeyFamily, readLocal, writeLocal } from '@/app/lib/local-store';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';

export interface IdentityKeys {
  identityId: string;
  /** This device's id under the identity. */
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  /** The person's EUDI anchor (the same for every identity of the person). */
  eudiHash: string;
  /** The identity's cluster on the server (`eudi_identity_link.profile_root`). */
  profileRoot: string;
  /** The identity's account secret; null until it has one. */
  accountSecret: string | null;
  /**
   * 3301 (F4): the identity's recovery key pair — the same on all its devices;
   * the public half is on the server, the private half goes sealed into the
   * person's Nest vault. Absent until set.
   */
  recoveryPublicJwk?: JsonWebKey | null;
  recoveryPrivateJwk?: JsonWebKey | null;
  /**
   * 3301 (H2b): the identity's account key — the same on all its devices,
   * travelling only sealed to a device that carries the identity
   * (`identity-account-key.ts`). Absent until made or received.
   */
  accountKey?: IdentityAccountKey | null;
  /** This device's cert of `accountKey` (signed with this device's key for the identity). */
  accountKeyCert?: { pub: string; sig: string } | null;
  /** The certs of the identity's other devices on this device, per account key. */
  siblingCerts?: IdentitySiblingCert[];
  /** 3301 (H4d): the account key's signature over this device's id for the identity. */
  deviceBinding?: { pub: string; sig: string } | null;
}

/** 3301 (H2b): an identity's account key record. */
export interface IdentityAccountKey {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

/** 3301 (H2b): another device of the identity, with its cert of the account key `pub`. */
export interface IdentitySiblingCert {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  /** Canonical public account key the cert is for. */
  pub: string;
  cert: string;
}

/** Prefix of the family — `profiles.ts` keeps it out of a profile's put-away stand. */
export const IDENTITY_KEYS_PREFIX = 'aregoland_identity_keys_';

const identityKeysKey = localKeyFamily(IDENTITY_KEYS_PREFIX, {
  stays: 'secret',
  why: 'Schlüsselpaar, Anker und Konto-Geheimnis einer eigenen Identität auf diesem Gerät.',
});

function isKeys(v: unknown, id: string): v is IdentityKeys {
  const k = v as Partial<IdentityKeys> | null;
  return !!k && typeof k === 'object' && k.identityId === id
    && typeof k.deviceId === 'string' && k.deviceId !== ''
    && !!k.publicKeyJwk && typeof k.publicKeyJwk === 'object'
    && !!k.privateKeyJwk && typeof k.privateKeyJwk === 'object'
    && typeof k.eudiHash === 'string' && k.eudiHash !== ''
    && typeof k.profileRoot === 'string' && k.profileRoot !== '';
}

export function readIdentityKeys(identityId: string): IdentityKeys | null {
  if (!identityId) return null;
  try {
    const parsed = JSON.parse(readLocal(IDENTITY_KEYS_PREFIX + identityId) ?? 'null') as unknown;
    if (!isKeys(parsed, identityId)) return null;
    const jwk = (v: unknown): JsonWebKey | null => (v && typeof v === 'object' ? v as JsonWebKey : null);
    return {
      ...parsed,
      accountSecret: typeof parsed.accountSecret === 'string' && parsed.accountSecret ? parsed.accountSecret : null,
      recoveryPublicJwk: jwk(parsed.recoveryPublicJwk),
      recoveryPrivateJwk: jwk(parsed.recoveryPrivateJwk),
    };
  } catch {
    return null;
  }
}

/** `false` when the device did not take the write. */
export function writeIdentityKeys(keys: IdentityKeys): boolean {
  return writeLocal(identityKeysKey(keys.identityId), JSON.stringify(keys));
}

/**
 * 3301 (H2): what a further identity keeps on this device beside its keys — its
 * MLS key-package pool (`mls/key-package.ts`) and the mirror of its signed
 * Signal bundle (`signal/local-bundle-mirror.ts`). Device stores like the keys:
 * outside every profile's put-away stand, gone with the keys.
 */
export const IDENTITY_MLS_POOL_PREFIX = 'aregoland_identity_mls_pool_';
/** 3301 (F6): where versions before 3359 kept a further identity's session token — now held in memory only (`inbox-identities.ts`). */
export const IDENTITY_SESSION_TOKEN_PREFIX = 'aregoland_identity_session_token_';
export const IDENTITY_SIGNAL_BUNDLE_PREFIX = 'aregoland_identity_signal_bundle_';
/** 7107: the checked bundles of the identity's other devices (`signal/local-bundle-mirror.ts`). */
export const IDENTITY_SIBLING_BUNDLES_PREFIX = 'aregoland_identity_sibling_bundles_';
/** Every per-identity device family (`profiles.ts` keeps them out of a put-away stand). */
export const IDENTITY_DEVICE_PREFIXES: readonly string[] = [
  IDENTITY_KEYS_PREFIX, IDENTITY_MLS_POOL_PREFIX, IDENTITY_SIGNAL_BUNDLE_PREFIX, IDENTITY_SIBLING_BUNDLES_PREFIX,
  IDENTITY_SESSION_TOKEN_PREFIX,
];

export function dropIdentityKeys(identityId: string): void {
  if (!identityId) return;
  for (const prefix of IDENTITY_DEVICE_PREFIXES) dropLocal(prefix + identityId);
}

/**
 * 3301 (H2): the FURTHER identity this device stands under `deviceId` — never
 * the page's own (that one keeps the plain keys it always had) — or null.
 */
export function furtherIdentityOfDevice(deviceId: string | null | undefined): string | null {
  if (!deviceId) return null;
  const active = activeSignalIdentityId();
  for (const id of listIdentityKeyIds()) {
    if (id !== active && readIdentityKeys(id)?.deviceId === deviceId) return id;
  }
  return null;
}

/** Every identity this device holds keys for (the ids). */
export function listIdentityKeyIds(): string[] {
  const ids: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(IDENTITY_KEYS_PREFIX) && k.length > IDENTITY_KEYS_PREFIX.length) ids.push(k.slice(IDENTITY_KEYS_PREFIX.length));
    }
  } catch { /* storage not readable — nothing listed */ }
  return ids;
}
