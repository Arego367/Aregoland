/**
 * 3301 (U1c): a profile's outward card — its nickname and its picture.
 *
 * „Bild und Spitzname ändern" on a profile card (U1) changes what the profile
 * is called and how it looks to the people who know it — and ONLY to them: its
 * identity contacts and the Häuser bound to it. Nothing of the page goes
 * along, and nothing of the profile reaches the page's contacts.
 *
 *  - the record (`registry.ts`) carries the new nickname and picture with their
 *    own stamp (`cardAt`) — it travels to the person's other devices with the
 *    identity list (F3);
 *  - every Haus bound to the identity is told the new name
 *    (`space-member-name.ts`);
 *  - its contacts get the profile's own card (`profile_share` from the
 *    identity's device, nickname + picture + its AL-ID) over its rooms — sent
 *    by `use-profile-broadcast` on {@link IDENTITY_CARD_CHANGED_EVENT} and on
 *    every reconnect.
 *
 * 5455: the rules run in the core (card 4, part `profileShare`, queries
 * `cardEdit`, `cardHouses`, `cardShare`, `cardAt`;
 * `core/src/cards/people/profile_share.rs`): the nickname trimmed, not empty,
 * at most {@link MAX_IDENTITY_NICKNAME} UTF-16 units, an emptied picture is
 * none, an unchanged card is no change, the Häuser bound to the identity. This
 * file reads and writes the identity list and tells the Häuser and the page.
 */

import { peopleAsk } from '@/app/lib/core/people-core';
import { getIdentity, listBindings, updateIdentity } from './registry';

export const IDENTITY_CARD_CHANGED_EVENT = 'aregoland-identity-card-changed';

/** Longest nickname a profile can carry (a display, not an essay) — the input's `maxLength`; the core's rule is the same figure. */
export const MAX_IDENTITY_NICKNAME = 60;

/** What the profile's contacts get (the `profile` of a `profile_share`). */
export interface IdentityCardShare {
  displayName: string;
  nickname: string;
  avatarBase64: string | null;
  alId?: string;
  /** 3301 (U2): what was taken over from the main profile. */
  firstName?: string;
  lastName?: string;
  status?: string;
}

/** The card as it stands, or null for an identity not here. */
export function identityCardShare(identityId: string): IdentityCardShare | null {
  return JSON.parse(peopleAsk<string>('profileShare', { q: 'cardShare', record: JSON.stringify(getIdentity(identityId)) })) as IdentityCardShare | null;
}

/** The card's stamp — what its receivers keep it by (newer wins). */
export function identityCardAt(identityId: string): string {
  return peopleAsk<string>('profileShare', { q: 'cardAt', record: JSON.stringify(getIdentity(identityId)) });
}

/**
 * Change a profile's nickname and/or picture. `false` when nothing was taken
 * (empty or too long a name, an identity not here, the store refused). The
 * Häuser are told right away; the contacts by the event (the P2P side).
 */
export async function setIdentityCard(identityId: string, card: { nickname?: string; avatar?: string | null }): Promise<boolean> {
  const plan = peopleAsk<{ take?: false; same?: true; card?: string }>('profileShare', {
    q: 'cardEdit', record: JSON.stringify(getIdentity(identityId)), card: JSON.stringify(card),
  });
  if (plan.same) return true;
  if (!plan.card) return false;
  const next = JSON.parse(plan.card) as { nickname: string; avatar?: string | null };
  if (!updateIdentity(identityId, { nickname: next.nickname, avatar: next.avatar, cardAt: new Date().toISOString() })) return false;
  const { publishSpaceMemberName } = await import('@/app/lib/space-member-name');
  for (const ref of peopleAsk<string[]>('profileShare', { q: 'cardHouses', identity: identityId, bindings: JSON.stringify(listBindings()) })) {
    publishSpaceMemberName(ref);
  }
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(IDENTITY_CARD_CHANGED_EVENT, { detail: { identityId } }));
  } catch { /* no window */ }
  return true;
}
