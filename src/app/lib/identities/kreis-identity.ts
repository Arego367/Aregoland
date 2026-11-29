/**
 * 3301 (H5c, rule A — CEO 3301bh): „me in this Kreis group".
 *
 * A Kreis group knows the person as exactly one of their own identities: the
 * one whose device stands in its member list. The receive side writes that
 * device there (`ownIdentityForRoom` of the pair room the invitation came
 * over), a profile's put-away stand brings its groups with the profile's
 * device in them, and a group the page founded names the page. So the member
 * list itself answers — no binding to keep in step with it.
 *
 * Everything the group sees of the person goes as that identity: its device id
 * (the pair rooms, `senderDeviceId`), its key and Signal store (the room picks
 * them, `ownSideFor`), its account key in every group proof (`as` in the
 * account-key API, H2b), its nickname — never the page's, never another
 * profile's.
 *
 * NOBODY MAY SPEAK — `null`: the group's member is an own identity whose keys
 * are NOT on this device (its data travelled here with the person's other
 * devices, its keys did not). Speaking there as the page would put the page's
 * id, key and account proof into a group that knows the person only as the
 * profile. Such a device reads; it does not send.
 *
 * Reads the member list raw (one key, no module of the group layer): the
 * proof and founder modules ask here, and the group layer imports them.
 * The chat row's `identityId` answers first where it is set: it outlives my
 * entry in the list (taken out of the group).
 */

import { loadIdentity, type UserIdentity } from '@/app/auth/identity';
import { chatRowTag, groupMembersOf, hereText, identityHere, identityPlacesAsk } from '@/app/lib/core/identity-places-core';
import { ownIdentityForDevice } from './haus-identity';

/**
 * The own identity a group knows the person as; `null` = nobody of this device
 * may speak in it. 5456: the rule is card 2's part `identityPlaces` (`kreis`):
 * the row's tag first (it stays when my entry has left the list — taken out —,
 * and a group that knew me as a profile never falls back to the page), then
 * the member list; it answers the page, the key of a further identity here,
 * or nobody.
 */
export function kreisIdentity(groupId: string | null | undefined): UserIdentity | null {
  const page = loadIdentity();
  const here = identityHere();
  const who = identityPlacesAsk<'page' | number | null>('kreis', {
    here: hereText(here),
    group: groupId || null,
    page: page?.deviceId ?? null,
    tag: groupId ? chatRowTag(groupId) : null,
    members: groupId ? groupMembersOf(groupId) : [],
  });
  if (who === 'page') return page;
  return who === null ? null : ownIdentityForDevice(here.keys[who][1]);
}

/** The device id this device speaks under in a group; null = it may not speak there. */
export function kreisDeviceId(groupId: string | null | undefined): string | null {
  return kreisIdentity(groupId)?.deviceId ?? null;
}

/** The further own identity (its id) a group belongs to; null for the page's groups. */
export function kreisIdentityId(groupId: string | null | undefined): string | null {
  const me = kreisIdentity(groupId);
  const here = identityHere();
  const at = identityPlacesAsk<number | null>('kreisId', { here: hereText(here), me: me?.deviceId ?? null, page: loadIdentity()?.deviceId ?? null });
  return at === null ? null : here.keys[at][0];
}
