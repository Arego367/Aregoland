/**
 * 2957cx: Channel / room entries a NOT-NEWER house sync still brings in.
 *
 * The house version is a counter, not a causal clock. A member with the list
 * right creates a chat while the founder is offline (version v+1, member
 * rank); the founder, still offline, edits the house (v+1, founder rank). On
 * the founder's device the member's sync then ties and loses the tie-break
 * (`resolveConflict`: higher role wins) — and the stale path merged only the
 * roster. The chat never reached the founder, and every later sync of the
 * member carried the version it had taken over from him, so it tied again.
 * Measured in check 6:P27: 8 minutes, reloads and re-syncs on both sides.
 *
 * A NEW entry is safe to take from such a sync: the lists merge as unions
 * anyway, and an entry this device never held cannot be a stale copy of a
 * change it made. The one entry that would be wrong is one this device
 * DELETED — the sender may simply not have heard of the deletion yet. That is
 * what the local record here is for: the ids this device removed (by its own
 * hand or by an authoritative sync), kept so that no sync — stale or not —
 * brings them back.
 *
 * On the house object next to `listKnownBy`. 4012ax: it travels to members in
 * the house sync (`listDeletedIds`, only when there is one), so a deletion no
 * longer hangs on the deleting device's earlier showing having arrived — the
 * receiver drops what a list-right sender names (`deletedBySender`). Bounded to the newest
 * {@link MAX_LIST_DELETED} ids; ids are random, so an old id dropping out of
 * the record can only matter for a copy that old still circulating. 4713e:
 * the ids of deleted posts (Termine among them) stand in the same record
 * (`space-posts-deleted.ts`).
 *
 * 3901b: the rules run in the core (`core/src/cards/house/lists.rs`, start
 * module); these functions are adapters — values cross as JSON text, sets as
 * lists.
 */

import { houseAsk, houseText, houseValue } from "@/app/lib/core/house-core";

export const MAX_LIST_DELETED = 256;

type Entry = { id?: unknown };

const ask = <T>(q: string, args: Record<string, unknown>): T => houseValue(houseAsk("lists", { q, ...args }));

/** The record after removing `ids` (newest last, bounded). */
export function noteListDeleted(prev: unknown, ids: Iterable<string>): string[] | undefined {
  return ask("noteDeleted", { prev: houseText(prev), ids: JSON.stringify([...ids]) });
}

/** The deleted ids as a set (empty for a missing / broken record). */
export function listDeletedSet(record: unknown): Set<string> {
  return new Set(ask<string[]>("deletedSet", { record: houseText(record) }));
}

/** `list` without the entries this device deleted. */
export function withoutDeleted<T extends Entry>(list: readonly T[] | undefined, deleted: ReadonlySet<string>): T[] {
  return ask("without", { list: houseText(list), deleted: JSON.stringify([...deleted]) });
}

/** Rooms without deleted rooms, and without deleted channels inside them. */
export function roomsWithoutDeleted<R extends Entry & { channels?: Entry[] }>(rooms: readonly R[] | undefined, deleted: ReadonlySet<string>): R[] {
  return ask("roomsWithout", { rooms: houseText(rooms), deleted: JSON.stringify([...deleted]) });
}

/**
 * What a not-newer sync adds: the incoming channels and rooms (already
 * filtered to what this device may see) whose ids this device neither holds
 * nor deleted. A channel new to a room held here is added to that room; no
 * other field of a held entry moves (that stays with a newer sync).
 */
export function listEntriesNewToDevice<C extends Entry, R extends Entry & { channels?: C[] }>(args: {
  localChannels: readonly C[] | undefined;
  localRooms: readonly R[] | undefined;
  incomingChannels: readonly C[] | undefined;
  incomingRooms: readonly R[] | undefined;
  deleted: ReadonlySet<string>;
}): { channels: C[]; rooms: R[]; added: boolean } {
  return ask("newToDevice", {
    localChannels: houseText(args.localChannels),
    localRooms: houseText(args.localRooms),
    incomingChannels: houseText(args.incomingChannels),
    incomingRooms: houseText(args.incomingRooms),
    deleted: JSON.stringify([...args.deleted]),
  });
}

/**
 * 5922 (6:P10): the held lists without the channels and rooms a sender with
 * the list right NAMED as deleted (`deletedBySender`, 4012ax), and the channel
 * ids whose data goes with them (a named room takes its channels along).
 * `null` when nothing is named. Used on the not-newer path: a member whose
 * version stood level with or ahead of the founder's (it took an admin's
 * state about the chat) dropped the founder's named deletion there, and the
 * chat stayed listed until some other member happened to send a newer state.
 */
export function dropNamedDeletions<C extends Entry, R extends Entry & { channels?: C[] }>(args: {
  localChannels: readonly C[] | undefined;
  localRooms: readonly R[] | undefined;
  named: { channelIds: readonly string[]; roomIds: readonly string[] };
}): { channels: C[]; rooms: R[]; purge: string[] } | null {
  const ids = new Set<string>([...args.named.channelIds, ...args.named.roomIds]);
  if (ids.size === 0) return null;
  const purge = new Set<string>(args.named.channelIds);
  for (const r of args.localRooms ?? []) {
    if (typeof r.id === "string" && args.named.roomIds.includes(r.id)) {
      for (const ch of r.channels ?? []) if (typeof ch.id === "string") purge.add(ch.id);
    }
  }
  return {
    channels: withoutDeleted(args.localChannels ?? [], ids),
    rooms: roomsWithoutDeleted(args.localRooms ?? [], ids),
    purge: [...purge],
  };
}
