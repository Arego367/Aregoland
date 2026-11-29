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

import { groupMemberLists, hereText, identityHere, identityPlacesAsk } from '@/app/lib/core/identity-places-core';
import type { IdentityRecord } from './registry';

/** The ids of the hidden identities on this device. */
export function hiddenIdentityIds(): Set<string> {
  // 5456: the rule is card 2's part `identityPlaces` (`hidden`).
  const here = identityHere();
  const at = identityPlacesAsk<number[]>('hidden', { here: hereText(here) });
  return new Set(at.map((i) => here.identities[i].id));
}

/** Is this own identity hidden? */
export function isIdentityHidden(identityId: string | null | undefined): boolean {
  return !!identityId && hiddenIdentityIds().has(identityId);
}

/** The markers of an entry, or null when there is none (`records` absent: the hidden ones). */
function markers(records?: IdentityRecord[]): string[] | null {
  const text = identityPlacesAsk<string | null>('markers', {
    here: hereText(), groups: groupMemberLists(), ...(records ? { records: JSON.stringify(records) } : {}),
  });
  return text === null ? null : JSON.parse(text) as string[];
}

/**
 * A matcher over an entry's id or content for these identities, or null when
 * there is none. The markers (card 2's part `identityPlaces`, 5456): the
 * identity's id, its device ids, its key's device here, its AL-ID, its
 * Häuser and Kreis groups — never one shorter than 8 units.
 */
export function identityMatcher(records: IdentityRecord[]): ((text: string) => boolean) | null {
  const list = markers(records);
  return list ? (text: string) => list.some((m) => text.includes(m)) : null;
}

/** The matcher for the hidden identities right now, or null while none is hidden. */
export function hiddenItemMatcher(): ((text: string) => boolean) | null {
  const list = markers();
  return list ? (text: string) => list.some((m) => text.includes(m)) : null;
}

/** A conversation row (Post) of a hidden identity? Its own tag, or a Haus bound to one. */
export function isHiddenConversation(row: { identityId?: string; id?: string; spaceId?: string }): boolean {
  // 5456: card 2's part `identityPlaces` (`hiddenRow`); the row's three members cross.
  return identityPlacesAsk<boolean>('hiddenRow', {
    here: hereText(), groups: groupMemberLists(), row: JSON.stringify({ identityId: row.identityId, id: row.id, spaceId: row.spaceId }),
  });
}
