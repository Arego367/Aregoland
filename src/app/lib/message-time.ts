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
 */

/** A usable send time from the wire, or `null` (missing, not a number, ≤ 0). */
export function readSentAt(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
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
  if (sentAt === null || sentAt === undefined) return now;
  // Older than anything the outboxes still deliver: not a send time, but a
  // wrong clock (a reset phone, `at: 1`). The arrival is the honest answer —
  // also where no floor exists yet (an empty chat, history from before `at`).
  if (sentAt < now - MAX_SENT_AGE_MS) return now;
  let at = sentAt;
  if (typeof floor === "number" && Number.isFinite(floor) && at < floor) at = floor;
  return at > now ? now : at;
}

/**
 * The floor for the next received message: the shown moment of the LAST entry
 * of the history, if it carries one. Entries written before the field existed
 * have only a wall clock (`HH:MM`, no date) — no floor can be read from them.
 */
export function lastShownAt(history: ReadonlyArray<{ at?: number }>): number | null {
  const last = history[history.length - 1];
  return last && typeof last.at === "number" && Number.isFinite(last.at) ? last.at : null;
}
