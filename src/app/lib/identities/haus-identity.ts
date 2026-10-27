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
import { getSessionToken, setSessionToken } from '@/app/auth/session-token';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { identityFor } from './resolver';
import { getIdentity, leaveBinding, listIdentities } from './registry';
import { furtherIdentityOfDevice, listIdentityKeyIds, readIdentityKeys } from './keys';
import { getIdentitySessionToken, setIdentitySessionToken } from './inbox-identities';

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

/**
 * 3301 (H2): whose Signal store (`signal/identity-scope.ts`) stands behind an
 * own device id — the page's scope for the page's device, the identity's id for
 * a further identity on this device, `undefined` when the id is not mine.
 * Everything a Haus encrypts, decrypts, signs into MLS or offers as a bundle
 * runs on the store of the identity it knows the person as; one store across
 * two identities would hand out the same Signal identity key and registration
 * id under both names and link them.
 */
export function signalScopeOfDevice(deviceId: string | null | undefined): string | null | undefined {
  if (!deviceId) return undefined;
  if (loadIdentity()?.deviceId === deviceId) return activeSignalIdentityId();
  for (const id of listIdentityKeyIds()) {
    if (readIdentityKeys(id)?.deviceId === deviceId) return id;
  }
  return undefined;
}

/**
 * 3301 (H2): the store to talk on as the own device `deviceId` — its identity's,
 * or the page's when the id is not mine (as before 3301).
 */
export function signalStoreScope(deviceId: string | null | undefined): string | null {
  const scope = signalScopeOfDevice(deviceId);
  return scope === undefined ? activeSignalIdentityId() : scope;
}

/** 3301 (H2): the Signal store scope a Haus uses (see {@link signalScopeOfDevice}). */
export function hausSignalScope(spaceId: string | null | undefined): string | null {
  return signalStoreScope(hausDeviceId(spaceId));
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
 * 3301 (H2): a line logged in as the own device `deviceId` (a Haus call line)
 * got a session token: it is that identity's — a further identity's token goes
 * to its own slot and never overwrites the page's (which every main route uses).
 */
export function keepSessionTokenOf(deviceId: string | null | undefined, token: string, ttlMs?: unknown): void {
  if (!deviceId || !token) return;
  const further = furtherIdentityOfDevice(deviceId);
  if (further) setIdentitySessionToken(further, token, ttlMs);
  else if (loadIdentity()?.deviceId === deviceId) setSessionToken(token, ttlMs);
}

/**
 * The person left this Haus or was removed from it: its binding goes, and an
 * identity left without any place notes the day (`leftAt`, 3301 U5). The
 * identity itself stays (F7).
 */
export function leaveHausBinding(spaceId: string, spaceName?: string | null): void {
  if (spaceId) leaveBinding(HAUS_KIND, spaceId, spaceName);
}

/**
 * 3301 (H3): the own identity on THIS side of a pair room (`<id>:<id>`) — the
 * page's when it is one side, else the further identity of this device that
 * is; the page's for a room that names neither (as before 3301). A frame that
 * came over a connection is answered as the identity that connection belongs
 * to (1:1 under a Haus identity, 3301 H4).
 */
export function ownIdentityForRoom(roomId: string | null | undefined): UserIdentity | null {
  const page = loadIdentity();
  if (!roomId || !roomId.includes(':')) return page;
  const sides = roomId.split(':');
  if (page && sides.includes(page.deviceId)) return page;
  for (const side of sides) {
    const me = ownIdentityForDevice(side);
    if (me) return me;
  }
  // 3301 (H5g): a room of one of the person's own identities whose keys are not
  // on this device (its conversation travelled here, its keys did not) —
  // nobody of this device speaks in it, least of all the page.
  if (sides.some((side) => isOwnIdentityDevice(side))) return null;
  return page;
}

/** 3301 (H5g): is `deviceId` a device of one of the person's own identities (any device of it)? */
export function isOwnIdentityDevice(deviceId: string | null | undefined): boolean {
  if (!deviceId) return false;
  return listIdentities().some((r) => r.deviceIds.includes(deviceId)) || !!furtherIdentityOfDevice(deviceId);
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
