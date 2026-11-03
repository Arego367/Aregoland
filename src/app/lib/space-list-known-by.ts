/**
 * 3004: Which channel / room ids each authorised sender has SHOWN this device.
 *
 * `channelsRemovedBySync` reads a deletion from an authoritative sync that
 * lacks a channel created before the sender's change. The house version is a
 * counter, not a causal clock: an admin's channel created concurrently with
 * the founder's next edit has an older `createdAt` and a lower version than
 * the founder's sync — which simply never knew it. Taken as a deletion, the
 * channel left the house and `purgeChannelData` wiped its history, media and
 * keys on every device the founder's sync reached.
 *
 * The lists merge as unions, so a sender that once held an id only loses it by
 * a deletion (its own or one it took over). An absence therefore counts only
 * where this sender's earlier sync showed the id; an id it never showed here
 * is "not known yet" and stays. Per sending DEVICE (a founder's PC that never
 * synced the channel does not speak for his phone).
 *
 * STRICTLY LOCAL, kept on the house object next to `listAuthorityVersion`
 * (`buildSyncPayload` picks its fields, it never travels). Bounded: only ids
 * the house still holds after the merge are kept.
 *
 * 3901b: the rules run in the core (`core/src/cards/house/lists.rs`, start
 * module); these functions are adapters — values cross as JSON text, sets as
 * lists.
 */

import { houseAsk, houseText, houseValue } from "@/app/lib/core/house-core";

export type ListKnownBy = Record<string, string[]>;

type Removed = { channelIds: string[]; roomIds: string[] };

const ask = <T>(q: string, args: Record<string, unknown>): T => houseAsk<T>("lists", { q, ...args });

/** Every channel / room id in a (wire or local) list pair, room channels included. */
export function listIdsOf(channels: unknown, rooms: unknown): Set<string> {
  return new Set(houseValue<string[]>(ask("idsOf", { channels: houseText(channels), rooms: houseText(rooms) })));
}

/**
 * Keep of `removed` only what `sender` showed this device before. A channel
 * of a room that goes counts with the room (as on the device that deleted it).
 */
export function removalsKnownToSender(
  removed: Removed,
  knownBy: unknown,
  sender: string,
  localRooms: unknown,
): Removed {
  return houseValue(ask("knownToSender", { removed: JSON.stringify(removed), knownBy: houseText(knownBy), sender: houseText(sender), localRooms: houseText(localRooms) }));
}

/**
 * The record after this sync: `sender` (when it may change a list) now has
 * shown the incoming ids; every entry is cut to the ids the house still holds.
 */
export function recordListKnownBy(
  prev: unknown,
  sender: string,
  senderMayChangeLists: boolean,
  incomingIds: ReadonlySet<string>,
  heldIds: ReadonlySet<string>,
): ListKnownBy | undefined {
  return houseValue(ask("recordKnownBy", {
    prev: houseText(prev), sender: houseText(sender), may: senderMayChangeLists,
    incoming: JSON.stringify([...incomingIds]), held: JSON.stringify([...heldIds]),
  }));
}

/**
 * 3004b: The record only learns what a sender SHOWS. A device with the list
 * right that merges in a channel / room from somebody else's sync holds it
 * from then on, but has shown it to nobody — its syncs go out on its own
 * changes only, and the version probe stays quiet while the versions are
 * equal. If its next change is deleting exactly that entry, every other
 * device reads the absence as "never known here" and keeps it for good; their
 * next sync even brings it back to the deleting device (union merge, no
 * tombstone). So such a device shows its lists once more right after the
 * merge (`listGained` → re-send to the members), and the receivers record
 * what a sync shows also when its version is not newer (`recordListKnownBy`
 * on the stale path of the listener) — the re-send carries the version just
 * taken over and is usually exactly that.
 */
export function listGained(before: ReadonlySet<string>, after: ReadonlySet<string>): boolean {
  return ask("gained", { before: JSON.stringify([...before]), after: JSON.stringify([...after]) });
}

/** Did the record change (order of ids does not count)? */
export function listKnownByChanged(prev: unknown, next: ListKnownBy | undefined): boolean {
  return ask("knownByChanged", { prev: houseText(prev), next: houseText(next) });
}

/**
 * 4012ax: what a sync deletes here — `removed` (the absences 2957/3004 already
 * count) plus every held channel or room the sender names in its
 * `listDeletedIds`, when it may change that list. An explicit deletion does
 * not hang on the sender's earlier showing having arrived, nor on the version
 * (`deleted_by_sender` in `core/src/cards/house/lists.rs`).
 */
export function deletedBySender(
  removed: Removed,
  incoming: unknown,
  mayChannels: boolean,
  mayRooms: boolean,
  localChannels: unknown,
  localRooms: unknown,
): Removed {
  return houseValue(ask("deletedBySender", {
    removed: JSON.stringify(removed), incoming: houseText(incoming), mayChannels, mayRooms,
    localChannels: houseText(localChannels), localRooms: houseText(localRooms),
  }));
}
