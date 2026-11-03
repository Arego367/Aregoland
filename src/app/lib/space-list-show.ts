/**
 * 4012ad (6:P27): show a sender the chats and rooms it lacks — until its own
 * syncs show them, not just once.
 *
 * THE CASE. A member with the list right makes a chat while the founder is
 * offline; the founder, still offline, changes the house. Online again, the
 * founder's sync is the newer one; this device keeps the chat (the union,
 * 3004) and shows it to the founder (4007ap), whose not-newer path takes what
 * it never held (2957cx) and shows it on (3004b). That showing went out ONCE.
 * The server buffers no house frame, so one lost POST — the founder's inbox
 * still reconnecting after its backoff, a session token the restarted server
 * forgot, a network drop — and the founder never got the chat, because the
 * founder's version stays the newer one and nothing showed it again (dev:
 * still missing after 6 minutes and a reload).
 *
 * NOW. The showing is owed while the sender may see an entry that its own
 * syncs never showed this device (`listKnownBy`, 3004b — the record the
 * founder's re-show fills). It is sent again on a short ladder and stops by
 * itself once the sender's sync carries the entries, when this device has
 * lost the list right, or after the last rung. One run per house and sender.
 */
import { filterChannelsForRecipient, filterRoomsForRecipient, spaceSyncSenderAuthority, spaceSyncSenderMay, SPACES_KEY } from "@/app/lib/spaces-domain";
import { listGained, listIdsOf } from "@/app/lib/space-list-known-by";
import { readLocal } from "@/app/lib/local-store";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";

/** The pauses between the showings (the first one goes at once). */
export const LIST_SHOW_RETRY_MS = [15_000, 45_000, 120_000, 300_000] as const;

type Send = (to: string, space: any) => unknown;
type Timer = (fn: () => void, ms: number) => unknown;

const running = new Set<string>();

function storedSpace(spaceId: string): any {
  try {
    const all: unknown = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
    return Array.isArray(all) ? all.find((s: any) => s?.id === spaceId) : undefined;
  } catch {
    return undefined;
  }
}

/** Does `peer` lack an entry it may see, judged by what it has shown this device? */
export function listOwedTo(space: any, peer: string): boolean {
  if (!space || !peer) return false;
  const visible = listIdsOf(
    filterChannelsForRecipient(space.channels ?? [], peer, space.members ?? []),
    filterRoomsForRecipient(space.rooms ?? space.subrooms ?? [], peer, space.members ?? [], space.founderId),
  );
  const shown = new Set<string>(Array.isArray(space.listKnownBy?.[peer]) ? space.listKnownBy[peer] : []);
  return listGained(shown, visible);
}

/** May this device show chats and rooms at all (judged as the others judge it: by role)? */
function mayShowList(space: any, me: string): boolean {
  const mine = spaceSyncSenderAuthority({
    members: space.members, customRoles: space.customRoles, founderId: space.founderId,
    senderDeviceId: me, myDeviceId: undefined,
  });
  return spaceSyncSenderMay(mine, "channels") || spaceSyncSenderMay(mine, "rooms");
}

/**
 * Show `peer` what it lacks of house `spaceId`, again on the ladder until its
 * sync shows it. A run already going for this house and sender is not doubled.
 */
export function showListToSender(
  spaceId: string,
  peer: string,
  me: string,
  opts: { send?: Send; setTimer?: Timer; read?: (id: string) => any } = {},
): void {
  if (!spaceId || !peer || !me || peer === me) return;
  const key = `${spaceId}|${peer}`;
  if (running.has(key)) return;
  const send = opts.send ?? ((to: string, sp: any) => sendSpaceSyncTo(to, sp));
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const read = opts.read ?? storedSpace;
  running.add(key);
  const rung = (i: number) => {
    const sp = read(spaceId);
    if (!sp || !mayShowList(sp, me) || !listOwedTo(sp, peer)) { running.delete(key); return; }
    void send(peer, sp);
    if (i >= LIST_SHOW_RETRY_MS.length) { running.delete(key); return; }
    setTimer(() => rung(i + 1), LIST_SHOW_RETRY_MS[i]);
  };
  rung(0);
}

/** Test hook: forget the runs. */
export function resetListShowRuns(): void {
  running.clear();
  gainedRuns.clear();
}

/**
 * 4012an (6:P27): what this device GAINED — chats or rooms it holds now and
 * never held — shown to every member who may see one of them, on the same
 * ladder, not once.
 *
 * THE CASE. The founder takes a chat a member made while he was offline
 * (2957cx) and shows it on (3004b). The others record from that showing
 * that the founder knows the chat (`listKnownBy`); only then does his later
 * deletion of it count there (3004: an absence counts only where the sender
 * had shown the id). That showing went out ONCE. One lost POST to a guest —
 * the founder's inbox still reconnecting, a dropped line — and the guest
 * never took the founder as one who knew the chat: the founder deleted it,
 * the member with the list right lost it, the guest kept it for good (dev:
 * still there after 5 minutes).
 *
 * NOW. Sent again on {@link LIST_SHOW_RETRY_MS}. The sender cannot see what a
 * receiver recorded (a guest never shows lists back), so the ladder runs to
 * its end — at most five showings per member and gain, and gains are rare.
 * It stops early for a member once none of the gained entries is still held
 * here for him (deleted, or no longer his to see), and for all once this
 * device lost the list right. A gain during a run joins it.
 */
const gainedRuns = new Map<string, Set<string>>();

/** The ids `after` holds that `before` did not. */
export function gainedIdsOf(before: ReadonlySet<string>, after: ReadonlySet<string>): string[] {
  return [...after].filter((id) => !before.has(id));
}

export function showGainedList(
  spaceId: string,
  me: string,
  gained: Iterable<string>,
  opts: { send?: Send; setTimer?: Timer; read?: (id: string) => any } = {},
): void {
  const ids = [...gained].filter((x) => typeof x === "string" && x);
  if (!spaceId || !me || ids.length === 0) return;
  const send = opts.send ?? ((to: string, sp: any) => sendSpaceSyncTo(to, sp));
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const read = opts.read ?? storedSpace;
  const start = read(spaceId);
  for (const m of start?.members ?? []) {
    const peer = m?.deviceId;
    if (typeof peer !== "string" || !peer || peer === me) continue;
    const key = `${spaceId}|${peer}`;
    const going = gainedRuns.get(key);
    if (going) { for (const id of ids) going.add(id); continue; }
    const mine = new Set(ids);
    gainedRuns.set(key, mine);
    const rung = (i: number) => {
      const sp = read(spaceId);
      if (!sp || !mayShowList(sp, me) || !findMember(sp, peer) || !seesAny(sp, peer, mine)) { gainedRuns.delete(key); return; }
      void send(peer, sp);
      if (i >= LIST_SHOW_RETRY_MS.length) { gainedRuns.delete(key); return; }
      setTimer(() => rung(i + 1), LIST_SHOW_RETRY_MS[i]);
    };
    rung(0);
  }
}

function findMember(space: any, peer: string): boolean {
  return Array.isArray(space?.members) && space.members.some((m: any) => m?.deviceId === peer);
}

/** Does this house still hold one of `ids` for `peer` to see? */
function seesAny(space: any, peer: string, ids: ReadonlySet<string>): boolean {
  const visible = listIdsOf(
    filterChannelsForRecipient(space.channels ?? [], peer, space.members ?? []),
    filterRoomsForRecipient(space.rooms ?? space.subrooms ?? [], peer, space.members ?? [], space.founderId),
  );
  for (const id of ids) if (visible.has(id)) return true;
  return false;
}
