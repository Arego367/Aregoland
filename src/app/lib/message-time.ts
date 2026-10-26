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

/**
 * The oldest send time still believed: a week of outbox deadline (S2, the
 * longest any queue keeps trying) plus a day of slack for clocks and the
 * stand-in delivery of a sister device.
 */
export const MAX_SENT_AGE_MS = 8 * 24 * 60 * 60 * 1000;

/**
 * The moment a received message shows. `sentAt` is the sender's stamp (already
 * read through {@link readSentAt}), `now` the receiver's clock at arrival,
 * `floor` the shown moment of the previous message in that chat (`null` when
 * unknown). The ceiling wins over the floor: a previous message stamped in the
 * future of this device's clock does not push this one there too.
 */
export function clampSentAt(sentAt: number | null | undefined, now: number, floor: number | null | undefined): number {
  // Older than anything the outboxes still deliver: not a send time, but a
  // wrong clock (a reset phone, `at: 1`) — the arrival is the honest answer.
  return peopleAsk<number>("time", {
    q: "clamp",
    sentAt: sentAt === null || sentAt === undefined ? null : num(sentAt),
    now: num(now),
    floor: typeof floor === "number" ? num(floor) : null,
  });
}

/** The fields of a history entry the rules read. */
function placed(history: ReadonlyArray<Placed | { at?: number }>): string {
  return JSON.stringify(history.map((m) => {
    const p = m as Placed;
    return { sender: p.sender, ...(typeof p.at === "number" ? { at: num(p.at) } : {}), ...(p.senderDeviceId !== undefined ? { senderDeviceId: p.senderDeviceId } : {}) };
  }));
}

/**
 * The floor for the next received message: the shown moment of the LAST entry
 * of the history, if it carries one. Entries written before the field existed
 * have only a wall clock (`HH:MM`, no date) — no floor can be read from them.
 */
export function lastShownAt(history: ReadonlyArray<{ at?: number }>): number | null {
  const last = history[history.length - 1];
  return peopleAsk<number | null>("time", { q: "last", history: last ? placed([last]) : "[]" });
}

/**
 * 3522bz (P99, card 4): a burst of files from one sender stands in the order it
 * was SENT, not in the order the files finished arriving. Several pictures and a
 * PDF picked at once each go as their own message, one after another, with
 * rising send times — but the small PDF is complete long before the first
 * picture, and the receiver used to append each at its finish (B showed d, a,
 * c, b for a, b, c, d). A received message whose send time lies before the
 * newest messages of the SAME sender, sent within {@link BURST_WINDOW_MS} of it,
 * goes in before them; never before a message of someone else (what I wrote in
 * between stays where I saw it) and never further back than the burst.
 */
export const BURST_WINDOW_MS = 10 * 60_000;

type Placed = { sender: string; at?: number; senderDeviceId?: string };

/** Where a message shown at `at` from `from` goes: the index in `history` to insert at. */
export function receivedIndex(history: ReadonlyArray<Placed>, at: number, from: Placed): number {
  return peopleAsk<number>("time", { q: "index", history: placed(history), at: num(at), from: placed([from]).slice(1, -1) });
}

/**
 * The shown moment and the place of a received message: {@link clampSentAt}
 * with the floor of the entry it goes after — not of the history's last entry,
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
