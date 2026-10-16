/**
 * 3301 (H5c, rule A — CEO 3301bh): which own identity speaks for a shared item.
 *
 * A task, a list, an appointment or a shopping list shared with others names
 * its people by device id — the organizer (`invitedBy`, `organizerDeviceId`),
 * the members, the roster. Everything this device sends about the item goes as
 * the own identity the item belongs to: its id on this device, its name, its
 * rooms.
 *
 * 3005x: WHICH identity that is comes first from where the item ARRIVED
 * (`arrivedAs`, written locally on first receipt by `applyReceivedInvite` /
 * `applyReceivedListInvite`, never taken from the wire). The ids in the item
 * are the SENDER's word: until 3005x a contact of the main account sent a task
 * naming the main account AND a profile, and the first tick went out as the
 * profile — the sender learned profile = main account. Without a record (an
 * item made here, or stored before 3005x) the ids still decide, but never
 * against the page: the page named → the page; exactly one profile named →
 * that profile; several profiles named → nobody.
 *
 * `''` — nobody here may speak for it (a profile's item whose keys are not on
 * this device, or an item naming several profiles): nothing goes.
 */

import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { loadOwnLinkedDeviceIds } from '@/app/lib/device-sync';
import { listIdentities } from './registry';
import { readIdentityKeys } from './keys';

/** An item as stored here: the own device id it arrived under (local only, 3005x). */
export type ArrivedItem = { arrivedAs?: string };

/** The own device id an item arrived under, if this device recorded one (3005x). */
export function arrivedAsOf(item: unknown): string | undefined {
  const v = (item as ArrivedItem | null | undefined)?.arrivedAs;
  return typeof v === 'string' && v ? v : undefined;
}

/**
 * The id this device speaks under for an item that names `ids` and (3005x)
 * arrived under `arrivedAs`; `pageId` when it is the page's.
 */
export function itemSpeaker(
  ids: Iterable<string | null | undefined>,
  pageId: string,
  arrivedAs?: string | null,
): string {
  const active = activeSignalIdentityId();
  const records = listIdentities().filter((r) => r.id !== active);
  const profileOf = (id: string) => records.find((r) => {
    const here = readIdentityKeys(r.id)?.deviceId;
    return id === here || r.deviceIds.includes(id);
  });
  const speakAs = (r: (typeof records)[number]) => readIdentityKeys(r.id)?.deviceId ?? '';
  // The identity it came to decides; an id that is no profile's is the page's.
  if (arrivedAs) {
    const r = profileOf(arrivedAs);
    return r ? speakAs(r) : pageId;
  }
  if (records.length === 0) return pageId;
  const named = new Set<(typeof records)[number]>();
  const pageIds = new Set<string>([pageId, ...loadOwnLinkedDeviceIds()]);
  let pageNamed = false;
  for (const id of ids) {
    if (!id) continue;
    if (pageIds.has(id)) { pageNamed = true; continue; }
    const r = profileOf(id);
    if (r) named.add(r);
  }
  if (pageNamed || named.size === 0) return pageId;
  return named.size === 1 ? speakAs([...named][0]) : '';
}

/** The speaker for a stored item (its people and, 3005x, the identity it arrived under). */
export function itemSpeakerOf(item: Parameters<typeof idsOfItem>[0], pageId: string): string {
  return itemSpeaker(idsOfItem(item), pageId, arrivedAsOf(item));
}

/** The people an item names (organizer first, then members). */
export function idsOfItem(item: { invitedBy?: string; organizerDeviceId?: string; invitedMembers?: ReadonlyArray<{ deviceId: string }> } | null | undefined): string[] {
  if (!item) return [];
  return [item.invitedBy, item.organizerDeviceId, ...(item.invitedMembers ?? []).map((m) => m.deviceId)].filter((d): d is string => !!d);
}
