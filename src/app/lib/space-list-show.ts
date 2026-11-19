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
import { SPACES_KEY } from "@/app/lib/spaces-domain";
import { readLocal } from "@/app/lib/local-store";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import { houseSync, houseSyncValue, houseText } from "@/app/lib/core/house-core";

// 4459d (N2): the rules — what a sender lacks, each rung of the two ladders,
// who is shown a gain, the ladder's pauses — run in the core
// (`core/src/cards/house/sync/small.rs`); this file keeps the runs, the
// timers and the sending.

/** The pauses between the showings (the first one goes at once) — the core's
 *  table (`listShowRetry`), held equal by the vectors `house-small-rules.json`. */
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
  return houseSync<boolean>("listOwedTo", { space: houseText(space), peer: houseText(peer) });
}

/** One rung of a ladder (the core): send now, and the pause before the next (`null` = the end). */
interface Rung { send: boolean; next: number | null }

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
    const r = houseSync<Rung>("listShowRung", { space: houseText(sp), peer: houseText(peer), me: houseText(me), i: houseText(i) });
    if (!r.send) { running.delete(key); return; }
    void send(peer, sp);
    if (r.next === null) { running.delete(key); return; }
    setTimer(() => rung(i + 1), r.next);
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
  return houseSyncValue<string[]>("gainedIdsOf", { before: houseText([...before]), after: houseText([...after]) });
}

export function showGainedList(
  spaceId: string,
  me: string,
  gained: Iterable<string>,
  opts: { send?: Send; setTimer?: Timer; read?: (id: string) => any } = {},
): void {
  const ids = houseSyncValue<string[]>("gainedClean", { gained: houseText([...gained]) });
  if (!spaceId || !me || ids.length === 0) return;
  const send = opts.send ?? ((to: string, sp: any) => sendSpaceSyncTo(to, sp));
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const read = opts.read ?? storedSpace;
  const start = read(spaceId);
  for (const peer of houseSyncValue<string[]>("gainedPeers", { space: houseText(start), me: houseText(me) })) {
    const key = `${spaceId}|${peer}`;
    const going = gainedRuns.get(key);
    if (going) { for (const id of ids) going.add(id); continue; }
    const mine = new Set(ids);
    gainedRuns.set(key, mine);
    const rung = (i: number) => {
      const sp = read(spaceId);
      const r = houseSync<Rung>("listGainedRung", { space: houseText(sp), peer: houseText(peer), me: houseText(me), ids: houseText([...mine]), i: houseText(i) });
      if (!r.send) { gainedRuns.delete(key); return; }
      void send(peer, sp);
      if (r.next === null) { gainedRuns.delete(key); return; }
      setTimer(() => rung(i + 1), r.next);
    };
    rung(0);
  }
}
