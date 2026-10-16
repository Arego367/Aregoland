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
 */

import { getIdentity, listBindings, updateIdentity } from './registry';
import { HAUS_KIND } from './haus-identity';

export const IDENTITY_CARD_CHANGED_EVENT = 'aregoland-identity-card-changed';

/** Longest nickname a profile can carry (a display, not an essay). */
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
  const record = getIdentity(identityId);
  if (!record) return null;
  return {
    displayName: record.nickname,
    nickname: record.nickname,
    avatarBase64: record.avatar,
    ...(record.alId ? { alId: record.alId } : {}),
    ...(record.fields ?? {}),
  };
}

/** The card's stamp — what its receivers keep it by (newer wins). */
export function identityCardAt(identityId: string): string {
  const record = getIdentity(identityId);
  return record?.cardAt || record?.createdAt || new Date(0).toISOString();
}

/**
 * Change a profile's nickname and/or picture. `false` when nothing was taken
 * (empty or too long a name, an identity not here, the store refused). The
 * Häuser are told right away; the contacts by the event (the P2P side).
 */
export async function setIdentityCard(identityId: string, card: { nickname?: string; avatar?: string | null }): Promise<boolean> {
  const record = getIdentity(identityId);
  if (!record) return false;
  const nickname = card.nickname === undefined ? record.nickname : card.nickname.trim();
  if (!nickname || nickname.length > MAX_IDENTITY_NICKNAME) return false;
  const avatar = card.avatar === undefined ? record.avatar : (card.avatar || null);
  if (nickname === record.nickname && avatar === record.avatar) return true;
  if (!updateIdentity(identityId, { nickname, avatar, cardAt: new Date().toISOString() })) return false;
  const { publishSpaceMemberName } = await import('@/app/lib/space-member-name');
  for (const b of listBindings()) {
    if (b.identityId === identityId && b.kind === HAUS_KIND) publishSpaceMemberName(b.ref);
  }
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(IDENTITY_CARD_CHANGED_EVENT, { detail: { identityId } }));
  } catch { /* no window */ }
  return true;
}
