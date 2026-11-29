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
import { linkDeviceIntoProfile, loadIdentity, registerProfileRecoveryKey } from '@/app/auth/identity';
import type { VaultIdentity } from '@/app/auth/eudi-recovery';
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
    void ensureRecoveryKeys()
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
