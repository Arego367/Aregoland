/**
 * 3301 (H1): „me in this Haus".
 *
 * A person may be in a Haus under an own identity (separated profile, 2.7.3):
 * then everything that Haus sees of them — its socket login, signatures, the
 * roster entry, the founder check, the join, the session token at Haus routes —
 * is that identity, never the main one and never another profile. Which one a
 * Haus uses is decided by the binding `{kind:'haus', ref:spaceId}` through the
 * one resolver (`identityFor`); without a binding it is the main identity, as
 * it always was.
 *
 * The Haus code asks HERE instead of `loadIdentity()`: {@link hausIdentity}
 * gives the full identity (key included) for a Haus, {@link isMeInHaus} answers
 * „is this device id me in that Haus", {@link hausSessionToken} the bearer for
 * Haus HTTP routes.
 */

import { loadIdentity, type UserIdentity } from '@/app/auth/identity';
import { getSessionToken } from '@/app/auth/session-token';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { identityFor } from './resolver';
import { getIdentity, leaveBinding } from './registry';
import { listIdentityKeyIds, readIdentityKeys } from './keys';
import { getIdentitySessionToken } from './inbox-identities';

/** The binding kind of a Haus (free string, device only). */
export const HAUS_KIND = 'haus';

/**
 * The identity a Haus knows the person as. `null` only when there is no
 * identity on the device at all. A binding to an identity whose keys are not
 * on this device falls back to the main identity — never to a wrong key.
 */
export function hausIdentity(spaceId: string | null | undefined): UserIdentity | null {
  const page = loadIdentity();
  if (!spaceId) return page;
  const id = identityFor({ kind: HAUS_KIND, ref: spaceId });
  // The page's own identity (main, or the active profile while the switch exists).
  if (id === activeSignalIdentityId()) return page;
  const keys = id ? readIdentityKeys(id) : null;
  if (!keys) return page;
  const record = getIdentity(id!);
  return {
    deviceId: keys.deviceId,
    displayName: record?.nickname || keys.deviceId,
    publicKeyJwk: keys.publicKeyJwk,
    privateKeyJwk: keys.privateKeyJwk,
    createdAt: record?.createdAt || '',
    keyType: 'jwk',
    keyMaterial: 'software',
    // The profile's main device is its first one (its root): the device that
    // publishes founder-only house state (ACLs, MLS) for it.
    isMainDevice: keys.deviceId === keys.profileRoot,
  } as UserIdentity;
}

/** The device id this device has in a Haus (see {@link hausIdentity}). */
export function hausDeviceId(spaceId: string | null | undefined): string | null {
  return hausIdentity(spaceId)?.deviceId ?? null;
}

/** Is `deviceId` THIS device in that Haus? */
export function isMeInHaus(spaceId: string | null | undefined, deviceId: string | null | undefined): boolean {
  return !!deviceId && deviceId === hausDeviceId(spaceId);
}

/**
 * The session token for Haus HTTP routes: the bound identity's own token
 * (issued on the inbox line, F6), else the page's.
 */
export function hausSessionToken(spaceId: string | null | undefined): string | null {
  if (spaceId) {
    const id = identityFor({ kind: HAUS_KIND, ref: spaceId });
    if (id && id !== activeSignalIdentityId() && readIdentityKeys(id)) return getIdentitySessionToken(id);
  }
  return getSessionToken();
}

/**
 * The person left this Haus or was removed from it: its binding goes, and an
 * identity left without any place notes the day (`leftAt`, 3301 U5). The
 * identity itself stays (F7).
 */
export function leaveHausBinding(spaceId: string): void {
  if (spaceId) leaveBinding(HAUS_KIND, spaceId);
}

/**
 * The own identity that stands under `deviceId` on this device — the page's,
 * or a further one from the identity key store — or null when the id is not
 * one of mine. For questions that have no Haus at hand („is this entry me?").
 */
export function ownIdentityForDevice(deviceId: string | null | undefined): UserIdentity | null {
  if (!deviceId) return null;
  const page = loadIdentity();
  if (page?.deviceId === deviceId) return page;
  for (const id of listIdentityKeyIds()) {
    const keys = readIdentityKeys(id);
    if (keys?.deviceId !== deviceId) continue;
    const record = getIdentity(id);
    return {
      deviceId: keys.deviceId,
      displayName: record?.nickname || keys.deviceId,
      publicKeyJwk: keys.publicKeyJwk,
      privateKeyJwk: keys.privateKeyJwk,
      createdAt: record?.createdAt || '',
      keyType: 'jwk',
      keyMaterial: 'software',
      // The profile's main device is its first one (its root): the device that
      // publishes founder-only house state (ACLs, MLS) for it.
      isMainDevice: keys.deviceId === keys.profileRoot,
    } as UserIdentity;
  }
  return null;
}
