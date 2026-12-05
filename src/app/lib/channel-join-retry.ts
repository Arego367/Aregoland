/**
 * 5923: a house chat's line whose join the server refused for want of the
 * reading right asks again — it never sits in front of the room for good.
 *
 * THE FAULT (tester 4011au, card 6 P36). A member became a reader of a fresh
 * chat (its role was changed after the chat was made). The server lets a
 * member into a restricted chat's room only if the reader list the founder's
 * device publishes (`/space-channel-acl`, 182k) names it — and that list
 * follows the change only once the founder's device has it and has published
 * again. The member's own device learned the change first, opened the chat,
 * and its join got `channel_access_denied`. The channel line did not read that
 * frame at all: the socket stayed open, never in the room, and nothing asked
 * again. Every post went past it — the founder's first post stood missing for
 * more than 100 s and came only when the member left the chat and opened it
 * again (a fresh line, a fresh join, by then admitted).
 *
 * The same shape as 5932 (a message from a member not yet in the founder's
 * list): a refusal that is only „not yet" was taken as final. Here the line
 * answers it by asking again — at once a little later, then with a growing gap
 * up to {@link JOIN_RETRY_MAX_MS}, for as long as the line stands — and the
 * join that is let in brings the history on its own (the digest after `joined`).
 *
 * Platform only: a timer at one socket. Who may read the room is the server's
 * rule (`memberMayReadChannel`), never decided here.
 */

/** First ask again after this long. */
export const JOIN_RETRY_FIRST_MS = 2_000;
/** Longest gap between two asks — the most a reader waits after the list caught up. */
export const JOIN_RETRY_MAX_MS = 30_000;

/** Does this frame refuse THIS line's join for the reading right? */
export function isChannelAccessDenied(frame: unknown, spaceId: string, channelId: string): boolean {
  if (!frame || typeof frame !== 'object') return false;
  const f = frame as { type?: unknown; space_id?: unknown; channel_id?: unknown };
  if (f.type !== 'channel_access_denied') return false;
  // The server names the room it refused; an older one may name nothing.
  if (f.space_id !== undefined && f.space_id !== spaceId) return false;
  if (f.channel_id !== undefined && f.channel_id !== channelId) return false;
  return true;
}

/**
 * The re-join of one line. `refused()` on every refusal books the next ask;
 * `joined()` and `stop()` end it. One instance per socket — a new line starts
 * at the first gap.
 */
export class ChannelJoinRetry {
  private gap = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** How many asks went out on this line — for the diagnosis line. */
  attempts = 0;

  constructor(
    private readonly rejoin: () => void,
    private readonly timers: {
      set: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
      clear: (t: ReturnType<typeof setTimeout>) => void;
    } = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) },
  ) {}

  /** The server refused the join. Returns the wait until the next ask. */
  refused(): number {
    this.gap = this.gap === 0 ? JOIN_RETRY_FIRST_MS : Math.min(this.gap * 2, JOIN_RETRY_MAX_MS);
    if (this.timer) this.timers.clear(this.timer);
    this.timer = this.timers.set(() => {
      this.timer = null;
      this.attempts++;
      this.rejoin();
    }, this.gap);
    return this.gap;
  }

  /** The join was let in: nothing more to ask, and a later refusal starts over. */
  joined(): void {
    this.stop();
    this.gap = 0;
  }

  /** The line ends. */
  stop(): void {
    if (this.timer) this.timers.clear(this.timer);
    this.timer = null;
  }

  /** Is an ask booked? For the smoke. */
  get waiting(): boolean {
    return this.timer !== null;
  }
}
