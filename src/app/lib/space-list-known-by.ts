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
 */

export type ListKnownBy = Record<string, string[]>;

type Removed = { channelIds: string[]; roomIds: string[] };

/** Every channel / room id in a (wire or local) list pair, room channels included. */
export function listIdsOf(channels: unknown, rooms: unknown): Set<string> {
  const out = new Set<string>();
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const x of list) {
      const id = (x as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id) out.add(id);
    }
  };
  add(channels);
  if (Array.isArray(rooms)) {
    add(rooms);
    for (const r of rooms) add((r as { channels?: unknown } | null)?.channels);
  }
  return out;
}

function knownSet(knownBy: unknown, sender: string): Set<string> {
  if (!sender || !knownBy || typeof knownBy !== "object") return new Set();
  const list = (knownBy as Record<string, unknown>)[sender];
  return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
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
  const known = knownSet(knownBy, sender);
  const roomIds = removed.roomIds.filter(id => known.has(id));
  const goneWithRoom = new Set<string>();
  if (Array.isArray(localRooms)) {
    for (const r of localRooms) {
      const room = r as { id?: unknown; channels?: unknown } | null;
      if (typeof room?.id !== "string" || !roomIds.includes(room.id)) continue;
      for (const id of listIdsOf(room.channels, undefined)) goneWithRoom.add(id);
    }
  }
  const channelIds = removed.channelIds.filter(id => known.has(id) || goneWithRoom.has(id));
  return { channelIds, roomIds };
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
  const out: ListKnownBy = {};
  if (prev && typeof prev === "object") {
    for (const [dev, list] of Object.entries(prev as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const kept = list.filter((x): x is string => typeof x === "string" && heldIds.has(x));
      if (kept.length) out[dev] = kept;
    }
  }
  if (sender && senderMayChangeLists) {
    const mine = new Set(out[sender] ?? []);
    for (const id of incomingIds) if (heldIds.has(id)) mine.add(id);
    if (mine.size) out[sender] = [...mine];
    else delete out[sender];
  }
  return Object.keys(out).length ? out : undefined;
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
  for (const id of after) if (!before.has(id)) return true;
  return false;
}

/** Did the record change (order of ids does not count)? */
export function listKnownByChanged(prev: unknown, next: ListKnownBy | undefined): boolean {
  const norm = (v: unknown): string => {
    if (!v || typeof v !== "object") return "{}";
    const out: Record<string, string[]> = {};
    for (const [dev, list] of Object.entries(v as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const ids = list.filter((x): x is string => typeof x === "string");
      if (ids.length) out[dev] = [...new Set(ids)].sort();
    }
    return JSON.stringify(Object.keys(out).sort().map(k => [k, out[k]]));
  };
  return norm(prev) !== norm(next);
}
