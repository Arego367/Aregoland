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
import { readLocal } from '@/app/lib/local-store';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { listIdentities } from './registry';
import { listIdentityKeyIds, readIdentityKeys } from './keys';
import { ownIdentityForDevice } from './haus-identity';

const MEMBERS_KEY_NAME = 'aregoland_group_members';
const CHATS_KEY_NAME = 'aregoland_chats';

/** The identity tag on the group's chat row (set where the group came in or was founded). */
function rowIdentityId(groupId: string): string | null {
  try {
    const rows = JSON.parse(readLocal(CHATS_KEY_NAME) ?? '[]') as Array<{ id?: unknown; identityId?: unknown }>;
    const row = Array.isArray(rows) ? rows.find((r) => r?.id === groupId) : undefined;
    return typeof row?.identityId === 'string' && row.identityId ? row.identityId : null;
  } catch {
    return null;
  }
}

function memberDeviceIds(groupId: string): string[] {
  try {
    const all = JSON.parse(readLocal(MEMBERS_KEY_NAME) ?? '{}') as Record<string, Array<{ deviceId?: unknown }>>;
    const list = all?.[groupId];
    return Array.isArray(list) ? list.map((m) => m?.deviceId).filter((d): d is string => typeof d === 'string' && d !== '') : [];
  } catch {
    return [];
  }
}

/** The own identity a group knows the person as; `null` = nobody of this device may speak in it. */
export function kreisIdentity(groupId: string | null | undefined): UserIdentity | null {
  const page = loadIdentity();
  if (!groupId) return page;
  const active = activeSignalIdentityId();
  // The row's tag first: it stays when my entry has left the list (taken out),
  // and a group that knew me as a profile must never fall back to the page.
  const tagged = rowIdentityId(groupId);
  if (tagged && tagged !== active) {
    const dev = readIdentityKeys(tagged)?.deviceId;
    return dev ? ownIdentityForDevice(dev) : null;
  }
  const members = new Set(memberDeviceIds(groupId));
  if (members.size === 0) return page;
  if (page && members.has(page.deviceId)) return page;
  for (const id of listIdentityKeyIds()) {
    if (id === active) continue;
    const dev = readIdentityKeys(id)?.deviceId;
    if (dev && members.has(dev)) return ownIdentityForDevice(dev);
  }
  // An own identity is the member through another of its devices: this device
  // speaks for it under its own id there — or, without its keys here, not at all.
  for (const r of listIdentities()) {
    if (r.id === active || !r.deviceIds.some((d) => members.has(d))) continue;
    const dev = readIdentityKeys(r.id)?.deviceId;
    return dev ? ownIdentityForDevice(dev) : null;
  }
  // Neither: the page as before (the page's other devices speak for its entry).
  return page;
}

/** The device id this device speaks under in a group; null = it may not speak there. */
export function kreisDeviceId(groupId: string | null | undefined): string | null {
  return kreisIdentity(groupId)?.deviceId ?? null;
}

/** The further own identity (its id) a group belongs to; null for the page's groups. */
export function kreisIdentityId(groupId: string | null | undefined): string | null {
  const me = kreisIdentity(groupId);
  if (!me || me.deviceId === loadIdentity()?.deviceId) return null;
  const active = activeSignalIdentityId();
  for (const id of listIdentityKeyIds()) {
    if (id !== active && readIdentityKeys(id)?.deviceId === me.deviceId) return id;
  }
  return null;
}
