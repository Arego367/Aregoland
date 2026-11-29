/**
 * 3347h: a contact's profile card that came over one of MY profile's rooms.
 *
 * The card is for the profile's contact and its conversation (3301 U1c) —
 * the peer may show the profile another name than the page. It never goes
 * into the page's shared profile, the page's contact or its AL-ID: before,
 * `onProfileShare` wrote it there first and only then took the profile's
 * branch, so a card for the profile overwrote what the page knows of that
 * person.
 *
 * Freshness is the profile's own: the card's stamp is kept on the identity
 * contact (`cardAt`), so an older card does not turn the name back, and the
 * AL-ID follows the same rule as on the page (`acceptSharedAlId`).
 *
 * 5455: the rules run in the core (card 4, part `profileShare`, queries
 * `cardName` and `cardApply`; `core/src/cards/people/profile_share.rs`). This
 * file finds the contact and the conversation, reads the stamps
 * (`Date.parse`) and the AL-ID's form (`normalizeAlId`), and saves what the
 * core names.
 */

import { normalizeAlId } from '@/app/auth/identity';
import { loadPersistedChats, savePersistedChat } from '@/app/lib/chats';
import { peopleAsk } from '@/app/lib/core/people-core';
import { findIdentityContact, saveIdentityContact } from './identity-contacts';

export interface IdentityCardShare {
  profile?: {
    displayName?: string;
    nickname?: string;
    alId?: unknown;
    avatarBase64?: string | null;
    withheld?: unknown;
  };
  updatedAt?: string;
}

const stampOf = (iso: string | undefined): number => {
  const n = Date.parse(iso ?? '');
  return Number.isNaN(n) ? 0 : n;
};

/** The name a card carries — never a bare device id (711). */
export function cardName(profile: IdentityCardShare['profile']): string {
  return JSON.parse(peopleAsk<string>('profileShare', { q: 'cardName', profile: profile === undefined ? undefined : JSON.stringify(profile) })) as string;
}

/**
 * Apply a card to the identity's contact and conversation of that peer.
 * `true` when something here changed (the lists draw again).
 */
export function applyCardToIdentity(args: {
  identityId: string;
  myDeviceId: string;
  senderId: string;
  share: IdentityCardShare;
}): boolean {
  const { identityId, myDeviceId, senderId, share } = args;
  const profile = share?.profile;
  const known = profile ? findIdentityContact(identityId, senderId) : null;
  const row = profile ? loadPersistedChats().find((c) => c.identityId === identityId && c.peerId === senderId) : undefined;
  const plan = peopleAsk<{ skip?: true; fresher: boolean; contact: string | null; named: boolean; chat: string | null }>('profileShare', {
    q: 'cardApply',
    known: known ? JSON.stringify(known) : null,
    share: JSON.stringify(share),
    alId: profile ? normalizeAlId((profile as { alId?: unknown }).alId) : null,
    shareAt: stampOf(share?.updatedAt),
    knownAt: stampOf(known?.cardAt),
    row: row ? JSON.stringify({ name: row.name, avatarUrl: row.avatarUrl }) : null,
  });
  if (plan.skip) return false;
  let dirty = false;
  if (plan.contact !== null && saveIdentityContact(JSON.parse(plan.contact), [myDeviceId]) && plan.named) dirty = true;
  if (!plan.fresher) return dirty;
  if (row && plan.chat !== null) {
    const c = JSON.parse(plan.chat) as { name?: string; avatarUrl?: string };
    if (savePersistedChat({ ...row, name: c.name as string, avatarUrl: c.avatarUrl as string })) dirty = true;
  }
  return dirty;
}

/** A large avatar that came in chunks over a profile's room: only the profile's conversation takes it. */
export function applyCardAvatarToIdentity(identityId: string, senderId: string, avatar: string): boolean {
  const row = loadPersistedChats().find((c) => c.identityId === identityId && c.peerId === senderId);
  if (!row || row.avatarUrl === avatar) return false;
  return savePersistedChat({ ...row, avatarUrl: avatar });
}
