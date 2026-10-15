/**
 * 3301 (H5b): what a HIDDEN identity keeps to itself in the one view.
 *
 * Hidden mode (2.7.4) exists so that someone at another own device, or looking
 * over the person's shoulder, does not see the profile. With the one view the
 * profile's data lie in the main stores, so two promises are kept here
 * (CEO 3301ag/3301t; a documented default Aras may overturn):
 *
 *  1. ITS TAGGED DATA NEVER TRAVEL BY THEMSELVES. Every entry that names the
 *     identity — its id, one of its device ids, its AL-ID, a Haus bound to it
 *     (chat rows `<peer>@<id>`, call log rows, its Häuser and Kreis groups
 *     with their data) —
 *     stays out of every send to the person's other devices
 *     (`setHomeItemMatcher` in `sync-engine.ts`). When it is shown again, its
 *     entries are announced afresh and travel from then on.
 *  2. ITS CONVERSATIONS STAY OUT OF THE POST until it is shown again with the
 *     unlock secret (2.7.7): no row, no unread count on the tile, no search
 *     hit; a new message still arrives and is stored, its notice shows no
 *     name, no preview, no tag and leads nowhere. A tag „über Haus X" in a
 *     visible Post would give away what hidden is meant to keep.
 *
 * Read on every call (no cache): hiding and showing take effect at once.
 */

import { readLocal } from '@/app/lib/local-store';
import { bindingFor, listBindings, listIdentities, type IdentityRecord } from './registry';
import { readIdentityKeys } from './keys';

/** The Kreis groups whose member list names one of these identities' devices (raw read, H5c). */
function groupsOf(records: IdentityRecord[]): string[] {
  const devices = new Set(records.flatMap((r) => [...r.deviceIds, readIdentityKeys(r.id)?.deviceId ?? '']).filter(Boolean));
  if (devices.size === 0) return [];
  try {
    const all = JSON.parse(readLocal('aregoland_group_members') ?? '{}') as Record<string, Array<{ deviceId?: unknown }>>;
    return Object.entries(all ?? {})
      .filter(([, list]) => Array.isArray(list) && list.some((m) => typeof m?.deviceId === 'string' && devices.has(m.deviceId)))
      .map(([groupId]) => groupId);
  } catch {
    return [];
  }
}

function hiddenRecords(): IdentityRecord[] {
  return listIdentities().filter((r) => r.hidden);
}

/** The ids of the hidden identities on this device. */
export function hiddenIdentityIds(): Set<string> {
  return new Set(hiddenRecords().map((r) => r.id));
}

/** Is this own identity hidden? */
export function isIdentityHidden(identityId: string | null | undefined): boolean {
  return !!identityId && hiddenIdentityIds().has(identityId);
}

/** Every string that marks an entry as one identity's: id, device ids, AL-ID, its Häuser. */
function markersOf(record: IdentityRecord, bindings = listBindings()): string[] {
  const out = new Set<string>([record.id, ...record.deviceIds]);
  const keysDevice = readIdentityKeys(record.id)?.deviceId;
  if (keysDevice) out.add(keysDevice);
  if (record.alId) out.add(record.alId);
  for (const b of bindings) if (b.identityId === record.id) out.add(b.ref);
  // Its Kreis groups (H5c): their content carries the group id.
  for (const g of groupsOf([record])) out.add(g);
  // Short strings could stand anywhere; every real marker is long.
  return [...out].filter((m) => m.length >= 8);
}

/** A matcher over an entry's id or content for these identities, or null when there is none. */
export function identityMatcher(records: IdentityRecord[]): ((text: string) => boolean) | null {
  if (records.length === 0) return null;
  const bindings = listBindings();
  const markers = records.flatMap((r) => markersOf(r, bindings));
  if (markers.length === 0) return null;
  return (text: string) => markers.some((m) => text.includes(m));
}

/** The matcher for the hidden identities right now, or null while none is hidden. */
export function hiddenItemMatcher(): ((text: string) => boolean) | null {
  return identityMatcher(hiddenRecords());
}

/** A conversation row (Post) of a hidden identity? Its own tag, or a Haus bound to one. */
export function isHiddenConversation(row: { identityId?: string; id?: string; spaceId?: string }): boolean {
  const hidden = hiddenIdentityIds();
  if (hidden.size === 0) return false;
  if (row.identityId && hidden.has(row.identityId)) return true;
  // A row id `<peer>@<identity>` (call log, mutes) carries its identity at the end.
  const at = row.id?.lastIndexOf('@') ?? -1;
  if (row.id && at > 0 && hidden.has(row.id.slice(at + 1))) return true;
  if (row.spaceId) {
    const b = bindingFor('haus', row.spaceId);
    if (b && hidden.has(b.identityId)) return true;
  }
  // A Kreis group whose member is a hidden identity (a row from before its tag).
  if (row.id && groupsOf(hiddenRecords()).includes(row.id)) return true;
  return false;
}
