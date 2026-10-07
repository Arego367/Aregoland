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
 * STRICTLY LOCAL, on the house object next to `listKnownBy` (it never travels,
 * `buildSyncPayload` picks its fields). Bounded to the newest
 * {@link MAX_LIST_DELETED} ids; ids are random, so an old id dropping out of
 * the record can only matter for a copy that old still circulating.
 */

import { listIdsOf } from "@/app/lib/space-list-known-by";

export const MAX_LIST_DELETED = 256;

type Entry = { id?: unknown };

/** The record after removing `ids` (newest last, bounded). */
export function noteListDeleted(prev: unknown, ids: Iterable<string>): string[] | undefined {
  const out = Array.isArray(prev) ? prev.filter((x): x is string => typeof x === "string" && !!x) : [];
  for (const id of ids) {
    if (typeof id !== "string" || !id) continue;
    const at = out.indexOf(id);
    if (at >= 0) out.splice(at, 1);
    out.push(id);
  }
  const kept = out.slice(-MAX_LIST_DELETED);
  return kept.length ? kept : undefined;
}

/** The deleted ids as a set (empty for a missing / broken record). */
export function listDeletedSet(record: unknown): Set<string> {
  return new Set(Array.isArray(record) ? record.filter((x): x is string => typeof x === "string") : []);
}

/** `list` without the entries this device deleted. */
export function withoutDeleted<T extends Entry>(list: readonly T[] | undefined, deleted: ReadonlySet<string>): T[] {
  return (list ?? []).filter(x => !(typeof x?.id === "string" && deleted.has(x.id)));
}

/** Rooms without deleted rooms, and without deleted channels inside them. */
export function roomsWithoutDeleted<R extends Entry & { channels?: Entry[] }>(rooms: readonly R[] | undefined, deleted: ReadonlySet<string>): R[] {
  if (!deleted.size) return [...(rooms ?? [])];
  return withoutDeleted(rooms, deleted).map(r => (Array.isArray(r.channels) && r.channels.some(ch => typeof ch?.id === "string" && deleted.has(ch.id))
    ? { ...r, channels: withoutDeleted(r.channels, deleted) }
    : r));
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
  const held = listIdsOf(args.localChannels, args.localRooms);
  const fresh = (x: Entry | null | undefined): boolean =>
    typeof x?.id === "string" && !!x.id && !held.has(x.id) && !args.deleted.has(x.id);
  let added = false;
  const channels = [...(args.localChannels ?? [])];
  for (const ch of args.incomingChannels ?? []) {
    if (!fresh(ch)) continue;
    channels.push(ch);
    held.add(ch.id as string);
    added = true;
  }
  const incomingById = new Map<string, R>();
  for (const r of args.incomingRooms ?? []) if (typeof r?.id === "string") incomingById.set(r.id, r);
  const rooms: R[] = (args.localRooms ?? []).map(room => {
    const inc = typeof room?.id === "string" ? incomingById.get(room.id) : undefined;
    const extra = (inc?.channels ?? []).filter(ch => fresh(ch));
    if (!extra.length) return room;
    for (const ch of extra) held.add(ch.id as string);
    added = true;
    return { ...room, channels: [...(room.channels ?? []), ...extra] };
  });
  for (const r of args.incomingRooms ?? []) {
    if (!fresh(r)) continue;
    rooms.push({ ...r, channels: withoutDeleted(r.channels, args.deleted) });
    held.add(r.id as string);
    added = true;
  }
  return { channels, rooms, added };
}
