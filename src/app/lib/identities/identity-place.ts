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
import { hereText, identityHere, identityPlacesAsk } from '@/app/lib/core/identity-places-core';
import { ownIdentityForRoom } from './haus-identity';
import { furtherIdentityOfDevice } from './keys';

export interface IdentityPlace {
  identityId: string;
  /** The name the other side knows the person by under this identity. */
  nickname: string;
  /** The Haus the identity is used in, or null when it is in none. */
  spaceId: string | null;
  /** That Haus's name as this device knows it, or null. */
  spaceName: string | null;
}

interface PlaceAnswer { record: number; binding: number | null; space: number | null; shown: boolean }

/**
 * 5456: the rule is card 2's part `identityPlaces` (`place`): the record, its
 * first Haus binding and that Haus here, and whether the one view shows it
 * (a Haus with a name, a profile not hidden).
 */
function placeAndShown(identityId: string | null | undefined): { place: IdentityPlace; shown: boolean } | null {
  if (!identityId) return null;
  const here = identityHere();
  const spaces = loadSpaces();
  const at = identityPlacesAsk<PlaceAnswer | null>('place', {
    here: hereText(here), identity: identityId, spaces: spaces.map((s) => ({ id: s.id, named: !!s.name })),
  });
  if (!at) return null;
  const space = at.space === null ? undefined : spaces[at.space];
  return {
    place: {
      identityId,
      nickname: here.identities[at.record].nickname,
      spaceId: at.binding === null ? null : here.bindings[at.binding].ref,
      spaceName: space?.name ?? null,
    },
    shown: at.shown,
  };
}

/** Where this own identity is used — null for the page's identity or an unknown id. */
export function identityPlaceOf(identityId: string | null | undefined): IdentityPlace | null {
  return placeAndShown(identityId)?.place ?? null;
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
  const at = placeAndShown(identityId);
  return at?.shown ? at.place as IdentityPlace & { spaceName: string } : null;
}

/** The own further identity a conversation id belongs to (`<peer>@<identity>`), or null. */
export function identityIdOfConversation(id: string | null | undefined): string | null {
  // 5456: card 2's part `identityPlaces` (`conversation`): the record's position.
  if (!id) return null;
  const here = identityHere();
  const at = identityPlacesAsk<number | null>('conversation', { here: hereText(here), id });
  return at === null ? null : here.identities[at].id;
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
