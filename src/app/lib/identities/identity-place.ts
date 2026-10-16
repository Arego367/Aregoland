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
import { HAUS_KIND, ownIdentityForRoom } from './haus-identity';
import { furtherIdentityOfDevice } from './keys';
import { isIdentityHidden } from './hidden-identities';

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

/**
 * 3301 (U4): the place as the one view SHOWS it — the Post tag „über Haus X",
 * the line „als <Spitzname> · über Haus X" in the chat head and on an incoming
 * call. Only for a conversation under a Haus identity; nothing for the page's,
 * for a profile in no Haus, and nothing at all while the profile is hidden
 * (CEO 3301t/3301bq: a tag in a visible place would give away what hidden
 * keeps).
 */
export function shownPlaceOf(identityId: string | null | undefined): (IdentityPlace & { spaceName: string }) | null {
  const place = identityPlaceOf(identityId);
  if (!place || !place.spaceName || isIdentityHidden(identityId)) return null;
  return place as IdentityPlace & { spaceName: string };
}

/** The own further identity a conversation id belongs to (`<peer>@<identity>`), or null. */
export function identityIdOfConversation(id: string | null | undefined): string | null {
  if (!id) return null;
  const at = id.lastIndexOf('@');
  if (at <= 0) return null;
  const suffix = id.slice(at + 1);
  return getIdentity(suffix) ? suffix : null;
}

/**
 * 3301 (U4): the own further identity on THIS side of a pair room — what the
 * chat head really gets (App passes the plain peer as `chatId` and the room as
 * `roomId`, never `<peer>@<identity>`). null for the main profile's rooms.
 */
export function identityIdOfRoom(roomId: string | null | undefined): string | null {
  const me = ownIdentityForRoom(roomId);
  return me ? furtherIdentityOfDevice(me.deviceId) : null;
}

/** The identity of a chat as the head knows it: its room first, the row id second. */
export function identityIdOfChat(chatId: string | null | undefined, roomId: string | null | undefined): string | null {
  return identityIdOfRoom(roomId) ?? identityIdOfConversation(chatId);
}
