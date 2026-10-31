/**
 * 3301 (U1c): the name a member carries in a Haus roster, after it joined.
 *
 * A Haus roster keeps the name from the join (`join_request.user_name`); a
 * PROFILE that changes its nickname („Bild und Spitzname ändern") has to tell
 * its Häuser, or its members go on seeing the old one. The way is the AL-ID's
 * (`space-member-al-id.ts`) and for the same reasons: one small, self-set
 * message to the founder, no version bump, no full sync; the founder spreads
 * it with its heartbeat roster; a stamp of its own (`displayNameAt`) so no
 * device that does not know it sets the name back.
 *
 * ONLY FOR A PROFILE'S HAUS, and only where the Haus has a name to change: a
 * Haus that wants the full name (`joinIdentityRequirement: 'fullName'`) keeps
 * what was typed at the join, and an entry without a name (joined with
 * `'none'`) never gets one. The page's name in its own Häuser is not touched
 * here (it never was updated after a join either).
 *
 * TRUST: like the AL-ID — not signed, a display and no right; the receiver
 * takes only the name of the authenticated sender, the stamp is capped against
 * the future, and the own device reads its name from its identity record.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { ownShareableNameAs } from '@/app/lib/app-helpers';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { houseRoles, houseRolesAct, houseText as T } from '@/app/lib/core/house-core';
import type { ShareableName } from '@/app/lib/shareable-name';

// 4010e: the rules run on the core (`core/src/cards/house/member_records.rs`,
// card 6 6.141 part 3e); this device's id in the house, whether it is a
// profile, the profile's name, the send and the change event stay here.

export interface SpaceMemberNameMessage {
  kind: 'space-member-name';
  space_id: string;
  /** Whose name — taken only when it is the authenticated sender. */
  device_id: string;
  display_name: string;
  /** ISO stamp — LWW anchor (`SpaceMember.displayNameAt`). */
  name_at: string;
}

export function isSpaceMemberNameMessage(payload: unknown): payload is SpaceMemberNameMessage {
  return houseRoles('isSpaceMemberNameMessage', { payload: T(payload) });
}

interface Written<R> {
  ret?: R;
  changed: boolean;
}

interface Stamped {
  stamped: boolean;
  announcedTo: string | null;
  message?: SpaceMemberNameMessage;
  prev?: { stamp: string; prev: { displayName: ShareableName; displayNameAt?: string } };
}

export interface PublishNameResult {
  stamped: boolean;
  announcedTo: string | null;
  sent?: Promise<boolean>;
}

/**
 * „This is my name here now." For a Haus that knows the person as a profile:
 * when its roster entry carries another name than the profile's nickname, the
 * entry is stamped and the founder is told. Called when the profile's card
 * changes and when the Haus is opened (a send that failed is tried again).
 */
export function publishSpaceMemberName(spaceId: string): PublishNameResult {
  const myId = spaceId ? hausIdentity(spaceId)?.deviceId : undefined;
  const profile = !!(myId && furtherIdentityOfDevice(myId));
  const w = houseRolesAct<Written<Stamped>>('publishSpaceMemberName', { spaceId: T(spaceId), me: T(myId), profile: T(profile), name: T(myId && profile ? ownShareableNameAs(myId) : undefined) });
  if (w.changed) notifySpacesChanged();
  const r = w.ret!;
  if (!r.message || !r.announcedTo || !r.prev || !myId) return { stamped: r.stamped, announcedTo: r.announcedTo };
  const { stamp, prev } = r.prev;
  const sent = sendSpaceSync(r.announcedTo, r.message)
    .then((res) => res.ok === true)
    .catch(() => false)
    .then((ok) => {
      // Not told: the entry goes back, so the next opening tries again.
      if (!ok && houseRolesAct<Written<never>>('rollBackName', { spaceId: T(spaceId), deviceId: T(myId), stamp: T(stamp), prev: T(prev) }).changed) notifySpacesChanged();
      return ok;
    });
  return { stamped: true, announcedTo: r.announcedTo, sent };
}

/** A name message from a member: only its own name, only by its stamp. */
export function applyIncomingMemberName(payload: SpaceMemberNameMessage, senderDeviceId: string): boolean {
  const space = payload?.space_id;
  const myId = typeof space === 'string' && space ? hausIdentity(space)?.deviceId : undefined;
  const w = houseRolesAct<Written<boolean>>('applyIncomingMemberName', { payload: T(payload), senderDeviceId: T(senderDeviceId), me: T(myId) });
  if (w.changed) notifySpacesChanged();
  return w.ret === true;
}
