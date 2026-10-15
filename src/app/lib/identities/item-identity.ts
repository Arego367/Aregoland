/**
 * 3301 (H5c, rule A — CEO 3301bh): which own identity speaks for a shared item.
 *
 * A task, a list, an appointment or a shopping list shared with others names
 * its people by device id — the organizer (`invitedBy`, `organizerDeviceId`),
 * the members, the roster. When one of those ids is a device of one of the
 * person's FURTHER identities (a profile), the item was made or received under
 * that profile, and everything this device sends about it goes as the profile:
 * its id on this device, its name, its rooms. Otherwise it is the page's item,
 * as before.
 *
 * `''` — the item is a profile's, but the profile's keys are not on this
 * device: nobody here may speak for it, and nothing goes.
 */

import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { listIdentities } from './registry';
import { readIdentityKeys } from './keys';

/** The id this device speaks under for an item that names `ids`; `pageId` when none is a profile's. */
export function itemSpeaker(ids: Iterable<string | null | undefined>, pageId: string): string {
  const active = activeSignalIdentityId();
  const records = listIdentities().filter((r) => r.id !== active);
  if (records.length === 0) return pageId;
  for (const id of ids) {
    if (!id) continue;
    for (const r of records) {
      const here = readIdentityKeys(r.id)?.deviceId;
      if (id === here || r.deviceIds.includes(id)) return here ?? '';
    }
  }
  return pageId;
}

/** The people an item names (organizer first, then members). */
export function idsOfItem(item: { invitedBy?: string; organizerDeviceId?: string; invitedMembers?: ReadonlyArray<{ deviceId: string }> } | null | undefined): string[] {
  if (!item) return [];
  return [item.invitedBy, item.organizerDeviceId, ...(item.invitedMembers ?? []).map((m) => m.deviceId)].filter((d): d is string => !!d);
}
