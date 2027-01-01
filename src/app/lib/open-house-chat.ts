/**
 * The house chat and the room page that stand open on this screen, and what is
 * said when this person may no longer see them (5530lk, 5530lr, card 6.24).
 *
 * The house screen closes them, tied to the state and not to a way of losing
 * them (`channelOnScreen`, `roomSeen` in `SpacesScreen.tsx`). One toast says why, and it can come
 * from two places: the inbox listener, whose sync may carry other notices of the
 * same change (a role lost, a room gone) — then this sentence leads them —, and
 * the screen, for every other way a house changes. Who speaks first silences the
 * other. A change made on this device itself is silent: the person knows.
 */
import i18n from "@/i18n/i18n";
import { accessNoticeHeadline } from "@/app/lib/space-access-notify";
import { canAccessRoom } from "@/app/lib/room-membership";
import { getRoomAncestors } from "@/app/lib/room-tree";
import { canSeeChannel, findSpaceMember, houseMyIds, memberRoleList, type Room, type Space } from "@/app/lib/spaces-domain";

export interface OpenHouseChat {
  spaceId: string;
  channelId: string;
  /** As it was called while the person could see it. */
  name: string;
  /** The room it belongs to, null for a chat of the house. */
  roomId: string | null;
  /** The rooms above that room, nearest first, as they were while it could be seen. */
  above: string[];
  /** The id this person has in the house. */
  me: string;
}

export interface OpenHouseRoomPage {
  spaceId: string;
  roomId: string;
  /** As it was called while the person could see it. */
  name: string;
  above: string[];
  me: string;
}

let open: OpenHouseChat | null = null;
let openRoom: OpenHouseRoomPage | null = null;
/** The open chat's (room's) end is already told, or this device brought it about. */
let silent = false;
let roomSilent = false;

/** The room a chat belongs to, null for a chat of the house (or one the house does not hold). */
export function roomOfHouseChat(space: Space, channelId: string): Room | null {
  return (space.rooms ?? []).find(r => (r.channels ?? []).some(c => c.id === channelId)) ?? null;
}

/**
 * Does the house as it stands hold this chat, and does the chat list show it to
 * me? The list's own rule: the reading right, not kept out of it, and for a
 * chat in a room the room itself.
 */
export function seesHouseChat(space: Space, channelId: string, me: string): boolean {
  const ofHouse = (space.channels ?? []).find(c => c.id === channelId);
  const room = ofHouse ? null : roomOfHouseChat(space, channelId);
  const channel = ofHouse ?? room?.channels?.find(c => c.id === channelId);
  if (!channel) return false;
  const mine = houseMyIds(space, me);
  return canSeeChannel(memberRoleList(findSpaceMember(space.members, me) ?? { role: "guest" }), channel)
    && !channel.excludedMemberIds?.some(id => mine.has(id))
    && (!room || canAccessRoom(space.rooms ?? [], room, me, space.members));
}

/** Is this room in the house as it stands, and may I see it? */
export function seesHouseRoom(space: Space, roomId: string, me: string): boolean {
  const room = (space.rooms ?? []).find(r => r.id === roomId);
  return !!room && canAccessRoom(space.rooms ?? [], room, me, space.members);
}

/** The ids of the rooms above this one, nearest first. Kept while it is open: a deleted room has no way up any more. */
export function roomsAbove(space: Space, roomId: string): string[] {
  return getRoomAncestors(space.rooms ?? [], roomId).map(r => r.id);
}

/** Where a lost room leads, as its own back arrow: the nearest room above it this person may see, else null (the house's chats). */
export function nearestRoomAbove(space: Space, above: readonly string[], me: string): Room | null {
  const id = above.find(a => seesHouseRoom(space, a, me));
  return (space.rooms ?? []).find(r => r.id === id) ?? null;
}

/** The house screen says which chat stands open (null: none). */
export function setOpenHouseChat(chat: OpenHouseChat | null): void {
  open = chat;
  silent = false;
}

export function openHouseChat(): OpenHouseChat | null {
  return open;
}

/** The house screen says which room page stands on it (null: none). */
export function setOpenHouseRoomPage(room: OpenHouseRoomPage | null): void {
  openRoom = room;
  roomSilent = false;
}

export function openHouseRoomPage(): OpenHouseRoomPage | null {
  return openRoom;
}

export function chatHiddenText(name: string): string {
  return i18n.t("spaces.accessNotice.chatHidden", { chat: name }) as string;
}

export function roomHiddenText(name: string): string {
  return i18n.t("spaces.accessNotice.roomHidden", { room: name }) as string;
}

function endsIn(next: Space): boolean {
  return !!open && open.spaceId === next.id && !seesHouseChat(next, open.channelId, open.me);
}

function roomEndsIn(next: Space): boolean {
  return !!openRoom && openRoom.spaceId === next.id && !seesHouseRoom(next, openRoom.roomId, openRoom.me);
}

/** This device is about to store `next` itself: what goes with it goes without a word. */
export function noteOwnHouseChange(next: Space): void {
  if (endsIn(next)) silent = true;
  if (roomEndsIn(next)) roomSilent = true;
}

/**
 * A received state is about to be stored: the toast's text when it ends the
 * open chat or the open room, null when it ends neither. The caller shows it.
 * `others` are the notices of the same change that may be shown: they follow as
 * „(+n more)". The chat's sentence stands first; without one the room's, and
 * then the room is not counted a second time among the others.
 */
export function openPlaceEndedBy(next: Space, others: readonly string[]): string | null {
  const chat = !silent && endsIn(next);
  const room = !roomSilent && roomEndsIn(next);
  if (!chat && !room) return null;
  if (room) roomSilent = true;
  if (chat) {
    silent = true;
    return accessNoticeHeadline([chatHiddenText(open!.name), ...others]);
  }
  // A notice of the same room carries the name the received state gives it.
  const now = (next.rooms ?? []).find(r => r.id === openRoom!.roomId)?.name;
  const again = others.findIndex(o => o === roomHiddenText(now ?? openRoom!.name));
  return accessNoticeHeadline([roomHiddenText(openRoom!.name), ...others.filter((_, i) => i !== again)]);
}

/** The screen closed the chat: must it still say so? Asked once; the chat's sentence covers a room that goes with it. */
export function chatEndUntold(): boolean {
  const untold = !silent;
  silent = true;
  roomSilent = true;
  return untold;
}

/** The screen closed the room page: must it still say so? Only for one it showed, asked once. */
export function roomEndUntold(roomId: string): boolean {
  const untold = !roomSilent && openRoom?.roomId === roomId;
  roomSilent = true;
  return untold;
}
