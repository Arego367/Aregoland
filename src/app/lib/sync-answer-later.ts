/**
 * 4015bc (P288 red on dev): a house change made seconds after another one
 * never reached a member who sat in the house.
 *
 * A change goes out as a version probe on the house's meta line; a member who
 * is behind asks with `space-version-sync-request`, and the changing device
 * answers with the house. That answer is throttled per member
 * (`BackfillThrottle`, one per `BACKFILL_COOLDOWN_MS`, gossip.ts) — and a
 * request inside the cooldown was dropped with nothing sent later. The
 * founder's two saves 4 s apart (write roles, then the chat's name) came to the
 * member as the first change only: the open chat took the new write right and
 * kept its old name for good.
 *
 * Now a refused request is answered ONCE after the cooldown, with the house as
 * it is then — several refusals for one member coalesce into that one answer,
 * so the throttle still bounds the work a member can cause. At most
 * {@link LATER_MAX} members wait at a time; the line's end clears them.
 */

/** Members whose answer may wait at once (the throttle's own peer bound). */
export const LATER_MAX = 64;

type Timer = ReturnType<typeof setTimeout>;

export class LaterAnswer {
  private readonly timers = new Map<string, Timer>();

  constructor(
    private readonly delayMs: number,
    private readonly setTimer: (run: () => void, ms: number) => Timer = (run, ms) => setTimeout(run, ms),
    private readonly clearTimer: (t: Timer) => void = (t) => clearTimeout(t),
  ) {}

  /**
   * A request the throttle refused: `answer` runs once, `delayMs` from now.
   * A further refusal for the same member before then changes nothing — the
   * one answer sends the house as it is when it runs.
   */
  later(requesterId: string, answer: () => void): void {
    if (this.timers.has(requesterId) || this.timers.size >= LATER_MAX) return;
    this.timers.set(requesterId, this.setTimer(() => {
      this.timers.delete(requesterId);
      answer();
    }, this.delayMs));
  }

  /** Members waiting for their answer (diagnosis, tests). */
  get waiting(): number {
    return this.timers.size;
  }

  /** The line ended: nobody waits any more. */
  stop(): void {
    for (const t of this.timers.values()) this.clearTimer(t);
    this.timers.clear();
  }
}
