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
 */

import { isDeviceId } from '@/app/auth/crypto';
import { loadPersistedChats, savePersistedChat } from '@/app/lib/chats';
import { acceptSharedAlId } from '@/app/lib/profile-share-guard';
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
  if (!profile) return '';
  if (profile.displayName && !isDeviceId(profile.displayName)) return profile.displayName;
  if (profile.nickname && !isDeviceId(profile.nickname)) return profile.nickname;
  return '';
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
  if (!share.profile) return false;
  const known = findIdentityContact(identityId, senderId);
  const fresher = !known?.cardAt || stampOf(share.updatedAt) > stampOf(known.cardAt);
  const withheld = Array.isArray(share.profile.withheld) && share.profile.withheld.includes('personal');
  const name = withheld ? '' : cardName(share.profile);
  const alId = acceptSharedAlId({ incoming: share.profile.alId, known: known?.alId, fresher });
  let dirty = false;
  if (known) {
    const next = { ...known };
    if (fresher) {
      if (withheld || name) next.displayName = name;
      if (share.updatedAt) next.cardAt = share.updatedAt;
    }
    if (alId) next.alId = alId;
    if (next.displayName !== known.displayName || next.cardAt !== known.cardAt || next.alId !== known.alId) {
      if (saveIdentityContact(next, [myDeviceId]) && (next.displayName !== known.displayName || next.alId !== known.alId)) dirty = true;
    }
  }
  if (!fresher) return dirty;
  const row = loadPersistedChats().find((c) => c.identityId === identityId && c.peerId === senderId);
  if (row) {
    const nextName = withheld ? '' : name || row.name;
    const nextAvatar = withheld ? '' : share.profile.avatarBase64 ?? row.avatarUrl;
    if (nextName !== row.name || nextAvatar !== row.avatarUrl) {
      if (savePersistedChat({ ...row, name: nextName, avatarUrl: nextAvatar })) dirty = true;
    }
  }
  return dirty;
}

/** A large avatar that came in chunks over a profile's room: only the profile's conversation takes it. */
export function applyCardAvatarToIdentity(identityId: string, senderId: string, avatar: string): boolean {
  const row = loadPersistedChats().find((c) => c.identityId === identityId && c.peerId === senderId);
  if (!row || row.avatarUrl === avatar) return false;
  return savePersistedChat({ ...row, avatarUrl: avatar });
}
