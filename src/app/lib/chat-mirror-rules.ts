/**
 * The chat mirror's rules (5985h, card 0 0.134.8): what `chat-mirror-sync.ts`
 * decides about a conversation mirrored between the own devices. The platform
 * reads what it knows (this device's id, the roster, contacts, children,
 * identities) and hands the facts in; the answer says what to do.
 *
 * `mirrorRoom` — whose room a mirrored pair room is here: a room without `:`
 * or without this device's id known stays as it came; one that names this
 * device is only made canonical; otherwise the side that is no own device is
 * the contact — and when that is not one side alone (the roster not yet
 * synced), the first side a contact, a contact's device or a linked child
 * names (`parts`, in the room's order). Nothing found: as it came.
 *
 * `identityOwner` — the further own identity a pair room belongs to (3301
 * H4c/H5g): none for a group room or a room of this device's page id; else
 * the first side whose device is a further identity's here, or that the
 * identity list names.
 *
 * `identityRoom` — where a profile's mirrored conversation lies here: the
 * peer, the side that is neither this device's id for the identity nor one of
 * the identity's devices; `null` = as it came.
 *
 * `mirrorsMessage` — an incoming call row is not mirrored (every ringing
 * device writes its own); everything else is.
 *
 * `mirrorFill` — a mirrored message already in the history is not taken
 * again; it only fills the missing bytes when it carries them (1830c) and the
 * room is kept.
 *
 * `mirrorLiveOnly` — a media message travels only live (no outbox): by its
 * `mediaId`, or by bytes in the message when it has no `mediaId`.
 *
 * The rules are the core's (`transport::sync::mirror`, asked through the
 * account card's sync questions); this file only hands the facts over.
 */
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export type RoomPart = { known: string | null; contact: boolean; child: boolean };
export type MirrorRoom = { as: "asIs" } | { as: "canon" } | { as: "contact"; contact: string };
export type IdentitySide = { further: string | null; listed: string | null };

function syncAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

export function mirrorRoom(room: string, me: string | null, own: string[], parts: RoomPart[]): MirrorRoom {
  const r = syncAsk<MirrorRoom>({
    q: "mirrorRoom", room, me, own,
    parts: parts.map((p) => ({ known: p.known, contact: p.contact, child: p.child })),
  });
  return r.as === "contact" ? { as: "contact", contact: r.contact } : { as: r.as };
}

export function identityOwner(room: string, page: string | null, sides: IdentitySide[]): string | null {
  return syncAsk<string | null>({
    q: "identityOwner", room, page,
    sides: sides.map((f) => ({ further: f.further, listed: f.listed })),
  });
}

export function identityRoom(room: string, mine: string | null, devices: string[]): string | null {
  return syncAsk<string | null>({ q: "identityRoom", room, mine, devices });
}

export function mirrorsMessage(type: unknown, sender: unknown): boolean {
  // Only a text can equal "call" / "me"; anything else goes as not given.
  return syncAsk<boolean>({
    q: "mirrorsMessage",
    type: typeof type === "string" ? type : undefined,
    sender: typeof sender === "string" ? sender : undefined,
  });
}

export function mirrorFill(persistable: boolean, hasBytes: boolean): boolean {
  return syncAsk<boolean>({ q: "mirrorFill", persistable, hasBytes });
}

export function mirrorLiveOnly(mediaId: unknown, hasBytes: boolean): boolean {
  // Whether a mediaId is given at all is the core's rule; what it reads as is JS's.
  return syncAsk<boolean>({ q: "mirrorLiveOnly", media: mediaId === undefined || mediaId === null ? null : !!mediaId, hasBytes });
}
