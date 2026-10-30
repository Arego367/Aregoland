/**
 * House members on the presence watch list (2802i).
 *
 * The presence snapshot is the only way an app learns the identity key of a
 * device that is not a contact (`learnIdentityKeyFromPresence`). The server
 * hands it out for „a named house both sit in" (`watchSpaces`, 1377f) — but
 * until 2802i the app named a house only for a queued contact request. A house
 * member who was no contact never got onto the list, so „An ein Mitglied
 * senden" said „Der Schlüssel dieses Mitglieds ist noch nicht bekannt" however
 * long both sat in the house (seen by the Tester while setting up 10:P5), and a
 * cross-owner copy waiting for such a member was never woken by its presence.
 *
 * Here each user of that path names its members, with the house as the reason:
 * the house cloud names the members whose key is still missing while it is open,
 * the cross-owner outbox names the recipients it still holds a copy for. The
 * list is memory only — it is rebuilt from those two whenever it is read.
 *
 * Its only import is the core's door (`house-core.ts`); the merge runs there.
 */

import { houseRights, houseText } from '@/app/lib/core/house-core';

/** memberDeviceId → spaceId the asker names as the reason. */
type HouseMemberSource = () => Record<string, string>;

const sources = new Map<string, HouseMemberSource>();

/** Fired when the list may have grown — the inbox line then re-sends
 *  `update_presence` with the full watch list. */
export const HOUSE_MEMBER_WATCH_CHANGED = 'aregoland:house-member-watch-changed';

export function houseMemberWatchChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(HOUSE_MEMBER_WATCH_CHANGED));
  }
}

/** Set (or with `null` drop) one user's members. Setting one fires the event. */
export function setHouseMemberWatch(owner: string, source: HouseMemberSource | null): void {
  if (source) {
    sources.set(owner, source);
    houseMemberWatchChanged();
  } else {
    sources.delete(owner);
  }
}

/** At most this many members ride along — the server takes 200 ids, and a big
 *  house must not push the contacts off the list for good. A member left out
 *  is asked for once others' keys are learned (they drop out of the list).
 *  The core holds the same limit (`HOUSE_MEMBER_WATCH_MAX` in `rights.rs`). */
export const HOUSE_MEMBER_WATCH_MAX = 50;

/**
 * All named members with their house; the first naming of a member wins.
 * 4010a: the merge is the core's (`core/src/cards/house/rights.rs`); a user
 * whose list throws is left out here.
 */
export function houseMemberWatch(): Record<string, string> {
  const lists: unknown[] = [];
  for (const source of sources.values()) {
    try { lists.push(source()); } catch { continue; }
  }
  return houseRights('memberWatch', { lists: houseText(lists) });
}
