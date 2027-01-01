/**
 * The house chat that stands open on this screen, and what is said when this
 * person may no longer see it (5530lk, card 6.24).
 *
 * The house screen closes it, tied to the state and not to a way of losing it
 * (`channelOnScreen` in `SpacesScreen.tsx`). One toast says why, and it can come
 * from two places: the inbox listener, whose sync may carry other notices of the
 * same change (a role lost, a room gone) — then this sentence leads them —, and
 * the screen, for every other way a house changes. Who speaks first silences the
 * other. A change made on this device itself is silent: the person knows.
 */
import i18n from "@/i18n/i18n";
import { canAccessRoom } from "@/app/lib/room-membership";
import { canSeeChannel, findSpaceMember, houseMyIds, memberRoleList, type Room, type Space } from "@/app/lib/spaces-domain";

export interface OpenHouseChat {
  spaceId: string;
  channelId: string;
  /** As it was called while the person could see it. */
  name: string;
  /** The room it belongs to, null for a chat of the house. */
  roomId: string | null;
  /** The id this person has in the house. */
  me: string;
}

let open: OpenHouseChat | null = null;
/** The open chat's end is already told, or this device brought it about. */
let silent = false;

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

/** The house screen says which chat stands open (null: none). */
export function setOpenHouseChat(chat: OpenHouseChat | null): void {
  open = chat;
  silent = false;
}

export function openHouseChat(): OpenHouseChat | null {
  return open;
}

export function chatHiddenText(name: string): string {
  return i18n.t("spaces.accessNotice.chatHidden", { chat: name }) as string;
}

function endsIn(next: Space): boolean {
  return !!open && open.spaceId === next.id && !seesHouseChat(next, open.channelId, open.me);
}

/** This device is about to store `next` itself: a chat that goes with it goes without a word. */
export function noteOwnHouseChange(next: Space): void {
  if (endsIn(next)) silent = true;
}

/** A received state is about to be stored: the sentence when it ends the open chat. The caller shows it. */
export function openChatEndedBy(next: Space): string | null {
  if (silent || !endsIn(next)) return null;
  silent = true;
  return chatHiddenText(open!.name);
}

/** The screen closed the chat: must it still say so? Asked once. */
export function chatEndUntold(): boolean {
  const untold = !silent;
  silent = true;
  return untold;
}
