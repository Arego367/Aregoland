/**
 * The time a 1:1 chat message shows (People card, chat delivery).
 *
 * The sender writes its send moment into the `msg` packet as `at` (ms epoch) —
 * the ORIGINAL one, also when the outbox or an own sister device sends it again
 * later. The receiver shows that moment instead of its own arrival clock, so a
 * message that waited (receiver offline, delivered by a stand-in) shows when it
 * was written, not when it came in.
 *
 * The sender's clock is not trusted blindly: the shown time is never later than
 * the receiver's own now, and never earlier than the message before it in that
 * chat — the chat is listed in arrival order, and its times must not run
 * backwards. A packet without the field (an older client) or with garbage in it
 * keeps today's behaviour: the arrival time.
 *
 * 3882c: the rules run in the core (card 4, `core/src/cards/people/time.rs`);
 * these are the adapters. A history goes in as the fields the rules read.
 */
import { peopleAsk, num } from "@/app/lib/core/people-core";

/** A usable send time from the wire, or `null` (missing, not a number, ≤ 0). */
export function readSentAt(raw: unknown): number | null {
  // Only a finite positive number is one; anything else stays here (no JSON for it).
  if (typeof raw !== "number") return null;
  return peopleAsk<number | null>("time", { q: "read", raw: Number.isFinite(raw) ? JSON.stringify(raw) : "null" });
}

/** The fields of a history entry the rules read. */
function placed(history: ReadonlyArray<Placed | { at?: number }>): string {
  return JSON.stringify(history.map((m) => {
    const p = m as Placed;
    return { sender: p.sender, ...(typeof p.at === "number" ? { at: num(p.at) } : {}), ...(p.senderDeviceId !== undefined ? { senderDeviceId: p.senderDeviceId } : {}) };
  }));
}

type Placed = { sender: string; at?: number; senderDeviceId?: string };

/** Where a message shown at `at` from `from` goes: the index in `history` to insert at. */
export function receivedIndex(history: ReadonlyArray<Placed>, at: number, from: Placed): number {
  return peopleAsk<number>("time", { q: "index", history: placed(history), at: num(at), from: placed([from]).slice(1, -1) });
}

/**
 * The shown moment and the place of a received message: the sender's
 * stamp held between the receiver's clock and the floor of the entry it goes after — not of the history's last entry,
 * which may be a later message of the same burst.
 */
export function placeReceived(
  history: ReadonlyArray<Placed>,
  sentAt: number | null | undefined,
  now: number,
  from: Placed,
): { at: number; index: number } {
  return peopleAsk<{ at: number; index: number }>("time", {
    q: "place",
    history: placed(history),
    sentAt: sentAt === null || sentAt === undefined ? null : num(sentAt),
    now: num(now),
    from: placed([from]).slice(1, -1),
  });
}

/** `list` with `msg` put in at its place ({@link receivedIndex} by its own `at`). */
export function insertReceived<T extends Placed>(list: readonly T[], msg: T): T[] {
  const index = typeof msg.at === "number" ? receivedIndex(list, msg.at, msg) : list.length;
  return [...list.slice(0, index), msg, ...list.slice(index)];
}
