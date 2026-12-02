/**
 * 3301 (F4): a lost phone takes none of the person's identities with it.
 *
 * Each identity (separated profile) gets a recovery key pair, the same on all
 * its devices: the public half lies at the profile's anchor on the server
 * (`/identity/profile-recovery-key`, first wins), the private half on the own
 * devices (`keys.ts`; a joining device gets it sealed with the grant) and,
 * sealed with the EUDI proof, in the person's Nest vault next to the account
 * (`RecoveryVault.identities`, `nest-recovery.ts`).
 *
 * After the account came back from the Nest (`OnboardingScreen` → „Konto
 * zurückholen"), {@link restoreIdentitiesFromVault} brings every identity back:
 * a new key pair for this device, signed into the profile's cluster with the
 * recovery key (`/identity/link` with `profile_recovery_proof`) — so even when
 * none of the profile's devices is left. The device inherits the profile's
 * AL-ID from its anchor; it never draws a new one (2.1.1). Hidden identities
 * come back too, hidden (CEO 3301e: explicit recovery restores them).
 *
 * 5457: the public half, the vault's identities (secret and recovery key
 * here, sorted by id) and the text the recovery key signs are card 2's part
 * `identityRegistry` (`recoveryPublic`, `vault`, `linkProof`); this file
 * keeps the key generation, the server calls and the stores.
 */

import { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair, signData } from '@/app/auth/crypto';
import { getEudiHash, linkDeviceIntoProfile, loadIdentity, registerAccountRecoveryKey, registerProfileRecoveryKey } from '@/app/auth/identity';
import { accountRecoveryJwkOf, type VaultIdentity } from '@/app/auth/eudi-recovery';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { ensureProfilesInitialized, listProfiles, placeJoinedProfile } from '@/app/lib/profiles';
import { asText, registryAsk } from '@/app/lib/core/identity-registry-core';
import { IDENTITIES_CHANGED_EVENT, getIdentity, putIdentity } from './registry';
import { listIdentityKeyIds, readIdentityKeys, writeIdentityKeys } from './keys';

/** The public half of a recovery key (no `d`). */
export function recoveryPublicOf(privateJwk: JsonWebKey): JsonWebKey {
  return JSON.parse(registryAsk<string>('recoveryPublic', { jwk: asText(privateJwk) })) as JsonWebKey;
}

/**
 * Give every identity this device holds a recovery key — once, first wins on
 * the server. `"taken"` means another own device set one before: its private
 * half arrives with the next grant, nothing is overwritten. Returns how many
 * keys were set now.
 */
export async function ensureRecoveryKeys(): Promise<number> {
  let set = 0;
  for (const id of listIdentityKeyIds()) {
    const keys = readIdentityKeys(id);
    if (!keys || keys.recoveryPrivateJwk) continue;
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const result = await registerProfileRecoveryKey({
      deviceId: keys.deviceId,
      publicKeyJwk: keys.publicKeyJwk,
      privateKeyJwk: keys.privateKeyJwk,
      profileRoot: keys.profileRoot,
      recoveryPublicJwk: recoveryPublicOf(privateJwk),
    });
    if (result !== 'set') continue;
    if (writeIdentityKeys({ ...keys, recoveryPrivateJwk: privateJwk, recoveryPublicJwk: recoveryPublicOf(privateJwk) })) set++;
  }
  return set;
}

/** The identities that go into the Nest vault: those with secret and recovery key here. */
export function identitiesForVault(): VaultIdentity[] {
  const entries = listIdentityKeyIds().map((id) => [id, asText(readIdentityKeys(id)), asText(getIdentity(id))]);
  return JSON.parse(registryAsk<string>('vault', { entries })) as VaultIdentity[];
}

/**
 * Bring the vault's identities onto this (recovered) device. Each one that
 * links comes back as a profile with its own secret and recovery key; one the
 * server refuses stays out (the account itself is back either way). Returns
 * the ids restored.
 */
export async function restoreIdentitiesFromVault(identities: VaultIdentity[], eudiHash: string): Promise<string[]> {
  const restored: string[] = [];
  if (!identities.length || !eudiHash) return restored;
  // The profile list must name the main profile first — a list holding only
  // the restored profiles would make the next start lose the main entry.
  const main = loadIdentity();
  if (main) ensureProfilesInitialized(main.deviceId);
  for (const v of identities) {
    if (readIdentityKeys(v.id) || listProfiles().some((p) => p.id === v.id)) continue;
    try {
      const pair = await generateIdentityKeyPair();
      const deviceId = await deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
      const timestamp = new Date().toISOString();
      const proof = registryAsk<string>('linkProof', { device: deviceId, eudi: eudiHash, ...(v.profile_root === undefined ? {} : { root: v.profile_root }), at: timestamp });
      const signature = await signData({ keyType: 'jwk', privateKeyJwk: v.recovery_jwk }, proof);
      const alId = await linkDeviceIntoProfile({
        deviceId, publicKeyJwk, privateKeyJwk, eudiHash, profileRoot: v.profile_root, timestamp,
        recoveryProof: { signature },
      });
      if (!writeIdentityKeys({
        identityId: v.id, deviceId, publicKeyJwk, privateKeyJwk, eudiHash,
        profileRoot: v.profile_root, accountSecret: v.account_secret,
        recoveryPrivateJwk: v.recovery_jwk, recoveryPublicJwk: recoveryPublicOf(v.recovery_jwk),
      })) continue;
      putIdentity({
        id: v.id, deviceIds: [deviceId], alId, nickname: v.nickname, avatar: null,
        createdAt: v.created_at || timestamp, hidden: v.hidden,
      });
      placeJoinedProfile({
        identityId: v.id, deviceId, publicKeyJwk, privateKeyJwk, eudiHash,
        accountSecret: v.account_secret, nickname: v.nickname, createdAt: v.created_at, hidden: v.hidden,
      });
      restored.push(v.id);
    } catch {
      /* this identity stays out; the account and the others come back */
    }
  }
  return restored;
}

// ── 5713: the ACCOUNT recovery key ──────────────────────────────────────────
//
// Each person device of an account holds its own key pair. The public half
// lies at the server (`/identity/account-recovery-key`), the private half here
// and, sealed with the EUDI proof, in the Nest vault (`account_recovery_jwk`).
// A device back from the Nest signs its `/identity/link` with it — the only
// voucher there is when no own device is left (decision 5713c). Set at every
// start until the server holds it, so an account leaves the unvouched
// transition by itself, whether or not it keeps a vault.

const ACCOUNT_RECOVERY_KEY = localKey('aregoland_account_recovery_key', {
  stays: 'secret',
  why: 'Private half of this device\'s account recovery key; it leaves the device only sealed in the own Nest vault.',
});

interface StoredAccountRecoveryKey {
  /** The private JWK (EC P-256, with `d`). */
  jwk: JsonWebKey;
  /** `<device id>|<hash>` the server took the public half for; empty until then. */
  registered: string;
}

function readAccountRecoveryKey(): StoredAccountRecoveryKey | null {
  const raw = readLocal(ACCOUNT_RECOVERY_KEY);
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { jwk?: unknown; registered?: unknown };
    const jwk = accountRecoveryJwkOf(o.jwk);
    return jwk ? { jwk, registered: typeof o.registered === 'string' ? o.registered : '' } : null;
  } catch {
    return null;
  }
}

/** The private account recovery key for the vault — only while the main identity runs here. */
export function accountRecoveryKeyForVault(): JsonWebKey | null {
  if (activeSignalIdentityId() !== null) return null;
  return readAccountRecoveryKey()?.jwk ?? null;
}

/**
 * Make this device's account recovery key and set its public half at the
 * server, once per device id and account. Returns whether the server holds it.
 */
export async function ensureAccountRecoveryKey(): Promise<boolean> {
  if (activeSignalIdentityId() !== null) return false;
  const identity = loadIdentity();
  const hash = getEudiHash()?.trim();
  if (!identity || !hash) return false;
  const tag = `${identity.deviceId}|${hash}`;
  let stored = readAccountRecoveryKey();
  if (stored?.registered === tag) return true;
  if (!stored) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = accountRecoveryJwkOf(await crypto.subtle.exportKey('jwk', pair.privateKey));
    if (!jwk) return false;
    stored = { jwk, registered: '' };
    if (!writeLocal(ACCOUNT_RECOVERY_KEY, JSON.stringify(stored))) return false;
  }
  const ok = await registerAccountRecoveryKey(identity, hash, recoveryPublicOf(stored.jwk));
  if (!ok) return false;
  return writeLocal(ACCOUNT_RECOVERY_KEY, JSON.stringify({ ...stored, registered: tag }));
}

let wired = false;

/**
 * At start and whenever the identity list changes: recovery keys for the
 * identities here, then the vault refreshed (it only re-deposits when its
 * content changed and a deposit exists).
 */
export function initIdentityRecovery(): void {
  if (wired) return;
  wired = true;
  const run = () => {
    void ensureAccountRecoveryKey()
      .catch(() => false)
      .then(() => ensureRecoveryKeys())
      .then(async () => {
        const { refreshRecoveryDepositIfStale } = await import('@/app/lib/nest/nest-recovery');
        await refreshRecoveryDepositIfStale();
      })
      .catch(() => undefined);
  };
  run();
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (typeof window !== 'undefined') {
    window.addEventListener(IDENTITIES_CHANGED_EVENT, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; run(); }, 2_000);
    });
  }
}
