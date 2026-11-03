/**
 * 4012ax (6:P27): what a house sync did with chats and rooms this device holds
 * and the sender's list LACKS — written to the `sync` probe of the diagnostics
 * (off by default, content-free: short ids, versions and counts, never a name).
 *
 * A founder's deletion of a chat reaches a member only when three things hold
 * there: the sync is newer than every list version an authorised sender showed
 * this device (`listDeletionGate`, 2957bk), the founder had shown the chat here
 * before (`listKnownBy`, 3004), and the guards of `channelsRemovedBySync`
 * (2957). A deletion that stayed („Prüf-Neu“ still at C after the founder's
 * deletion, 4012am/4012aw) left no trace of which one failed — the dev runs
 * could only be guessed at. These lines say it: a not-newer sync that lacks
 * held entries (`stale`), and a newer one that removed some (`removed`) or
 * kept them (`kept`, with whether the gate was open and how many of the kept
 * ones the sender had shown here).
 */
import { listIdsOf } from "@/app/lib/space-list-known-by";
import { logDiag, shortId } from "@/app/lib/diagnostics";

export type ListAbsence = {
  /** `stale` = not newer here; `newer` = taken as the newer state. */
  path: "stale" | "newer";
  spaceId: string;
  sender: string;
  /** May the sender change channels or rooms (`spaceSyncSenderMay`)? */
  senderMay: boolean;
  incomingVersion: number | null | undefined;
  localVersion: number | null | undefined;
  /** `listAuthorityVersion` before this sync. */
  seen?: { channels?: number; rooms?: number } | null;
  /** The deletion gate's verdict (newer path only). */
  gate?: { channels: boolean; rooms: boolean } | null;
  heldChannels: unknown;
  heldRooms: unknown;
  incomingChannels: unknown;
  incomingRooms: unknown;
  /** What the newer sync deleted here. */
  removed?: { channelIds: string[]; roomIds: string[] } | null;
  /** `listKnownBy` before this sync. */
  knownBy?: unknown;
};

/** The probe line for a sync, or `null` when it lacks nothing held here. */
export function listAbsenceLine(a: ListAbsence): { ev: string; detail: string } | null {
  if (!a.senderMay) return null;
  const held = listIdsOf(a.heldChannels, a.heldRooms);
  const incoming = listIdsOf(a.incomingChannels, a.incomingRooms);
  const lacking = [...held].filter((id) => !incoming.has(id));
  if (lacking.length === 0) return null;
  const head = `v=${a.incomingVersion ?? "-"} local=${a.localVersion ?? "-"} seen=${a.seen?.channels ?? "-"}/${a.seen?.rooms ?? "-"} lacks=${lacking.length}`;
  if (a.path === "stale") return { ev: "house list: not newer", detail: head };
  const removed = new Set([...(a.removed?.channelIds ?? []), ...(a.removed?.roomIds ?? [])]);
  const kept = lacking.filter((id) => !removed.has(id));
  const shownList = (a.knownBy as Record<string, unknown> | null | undefined)?.[a.sender];
  const shown = new Set(Array.isArray(shownList) ? shownList : []);
  const keptShown = kept.filter((id) => shown.has(id)).length;
  const gate = `gate=${a.gate?.channels ? 1 : 0}/${a.gate?.rooms ? 1 : 0}`;
  if (kept.length === 0) return { ev: "house list: removed", detail: `${head} removed=${removed.size} ${gate}` };
  return { ev: "house list: absence kept", detail: `${head} removed=${removed.size} kept=${kept.length} shownBySender=${keptShown} ${gate}` };
}

/** Write the line of {@link listAbsenceLine} to the `sync` probe. Never throws. */
export function noteListAbsence(a: ListAbsence): void {
  try {
    const line = listAbsenceLine(a);
    if (line) logDiag("sync", line.ev, `space=${shortId(a.spaceId)} from=${shortId(a.sender)} ${line.detail}`);
  } catch { /* a probe line never stops a sync */ }
}
