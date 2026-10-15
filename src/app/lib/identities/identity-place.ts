/**
 * 3301 (H4): „als <Spitzname> · über Haus X" — where a conversation under a
 * further own identity comes from, derived from its binding.
 *
 * An identity carries no purpose; its bindings say where it is used
 * (`registry.ts`). For a Haus binding that is the Haus the person knows the
 * other side from. The one view (Post row, chat head, incoming call — 3301 U4)
 * shows it; this file only answers the question, from the device's own data:
 * the identity's nickname and the name of the Haus it is bound to. Nothing of
 * it leaves the device.
 *
 * An identity bound to several Häuser names the one it was bound to first
 * (the oldest binding stands first in the list); an identity without a Haus
 * (a ready profile, or one whose Haus was left) names none.
 */

import { loadSpaces } from '@/app/lib/spaces-domain';
import { getIdentity, listBindings } from './registry';
import { HAUS_KIND } from './haus-identity';

export interface IdentityPlace {
  identityId: string;
  /** The name the other side knows the person by under this identity. */
  nickname: string;
  /** The Haus the identity is used in, or null when it is in none. */
  spaceId: string | null;
  /** That Haus's name as this device knows it, or null. */
  spaceName: string | null;
}

/** Where this own identity is used — null for the page's identity or an unknown id. */
export function identityPlaceOf(identityId: string | null | undefined): IdentityPlace | null {
  if (!identityId) return null;
  const record = getIdentity(identityId);
  if (!record) return null;
  const binding = listBindings().find((b) => b.identityId === identityId && b.kind === HAUS_KIND);
  const space = binding ? loadSpaces().find((s) => s.id === binding.ref) : undefined;
  return {
    identityId,
    nickname: record.nickname,
    spaceId: binding?.ref ?? null,
    spaceName: space?.name ?? null,
  };
}

/** The place of a conversation row, an incoming call or a request (their `identityId`). */
export function conversationPlaceOf(item: { identityId?: string | null } | null | undefined): IdentityPlace | null {
  return identityPlaceOf(item?.identityId ?? null);
}
