/**
 * Timed resend of a pending contact request while the sender's app is open.
 *
 * A contact request to somebody the server knows no reason for (a request from
 * a recommendation, or from a house list while the target does not have the
 * house open) is answered with `delivered: null` — the same answer for online,
 * offline and unknown — and the sender gets no presence for the target either.
 * The drain at every own connect (`flushContactOutbox`) is then the only retry,
 * and a target that comes online while the sender's app simply stays open got
 * nothing until the sender's next connect. This schedule closes that gap: the
 * request goes out again on a backoff, re-signed through `sendContactRequest`,
 * until the target answers, the request is removed, or its deadline
 * (`triesUntil`) ends.
 *
 * Only for software-key accounts: a touch account signs with a fingerprint, and
 * a timer must never prompt for one (456). The timer itself lives in
 * `contact-pairing.ts` (`startContactRequestResends`); this file is the pure
 * schedule, so it can be run with a fake clock.
 *
 * Rate: the server takes at most 10 `/contact-request` per minute and sender
 * and answers more with 429 (`/sym-pairing` and `/contact-share` each have their
 * own limiter of the same size). A 429 leaves the request queued for the next
 * try, but a refused post is a wasted one. The schedule therefore sends at most
 * {@link CONTACT_REQUEST_RESEND_MAX_PER_MIN} per minute, counting every post of
 * this device in that minute (own sends, the connect drain), not only its own;
 * the connect drain holds itself to the same count per endpoint
 * ({@link postBudget}, {@link postSlotFreesAt}).
 */

/** Gaps between two resends of the same request: 30 s, 1 min, 2 min, 5 min,
 *  then every 15 min (the last step repeats). */
export const CONTACT_REQUEST_RESEND_STEPS_MS = [30_000, 60_000, 120_000, 300_000, 900_000] as const;
/** Each gap is stretched or shortened by up to this share, so many senders
 *  (and many requests of one sender) do not knock in step. */
export const CONTACT_REQUEST_RESEND_JITTER = 0.2;
/** Posts per rolling minute the timer allows itself, all posts of this device
 *  included. Well below the server's 10. */
export const CONTACT_REQUEST_RESEND_MAX_PER_MIN = 4;
const MINUTE_MS = 60_000;

function postsInWindow(recentPosts: readonly number[], now: number): number[] {
  return recentPosts.filter((t) => t > now - MINUTE_MS && t <= now).sort((a, b) => a - b);
}

/** How many more posts the rolling minute allows at `now`. */
export function postBudget(recentPosts: readonly number[], now: number): number {
  return Math.max(0, CONTACT_REQUEST_RESEND_MAX_PER_MIN - postsInWindow(recentPosts, now).length);
}

/** When the next post is allowed again: `now` if the minute still has room,
 *  else the moment the oldest post that fills it leaves the window. */
export function postSlotFreesAt(recentPosts: readonly number[], now: number): number {
  const posts = postsInWindow(recentPosts, now);
  if (posts.length < CONTACT_REQUEST_RESEND_MAX_PER_MIN) return now;
  return posts[posts.length - CONTACT_REQUEST_RESEND_MAX_PER_MIN] + MINUTE_MS;
}

/** Where one request stands in the schedule. `attempt` counts the resends done
 *  since the timer started (the connect drain is attempt 0). */
export interface ResendTrack {
  attempt: number;
  nextAt: number;
}

/** The gap before resend number `attempt + 1`. `rand` in [0, 1). */
export function contactRequestResendDelay(attempt: number, rand: number): number {
  const steps = CONTACT_REQUEST_RESEND_STEPS_MS;
  const base = steps[Math.min(Math.max(0, attempt), steps.length - 1)];
  const r = Number.isFinite(rand) ? Math.min(Math.max(rand, 0), 1) : 0.5;
  return Math.round(base * (1 + CONTACT_REQUEST_RESEND_JITTER * (2 * r - 1)));
}

export interface ResendPlan {
  /** Targets whose request goes out now, oldest due first. */
  due: string[];
  /** The schedule after this tick (only requests still pending). */
  track: Map<string, ResendTrack>;
  /** When the next tick is needed; `null` when nothing is pending. */
  wakeAt: number | null;
}

/**
 * One tick of the schedule.
 *
 * @param pending  targets with a contact request that is still being tried
 *                 (the caller filters by kind and deadline)
 * @param track    the schedule so far; not changed, a new one is returned
 * @param recentPosts  times of this device's `/contact-request` posts
 * @param rand     random source in [0, 1) for the jitter
 */
export function planContactRequestResends(
  pending: readonly string[],
  track: ReadonlyMap<string, ResendTrack>,
  now: number,
  recentPosts: readonly number[],
  rand: () => number = Math.random,
): ResendPlan {
  const next = new Map<string, ResendTrack>();
  // Answered, removed or ended requests fall out of the schedule here; new ones
  // start at the first step.
  for (const id of new Set(pending)) {
    next.set(id, track.get(id) ?? { attempt: 0, nextAt: now + contactRequestResendDelay(0, rand()) });
  }
  const inWindow = postsInWindow(recentPosts, now);
  let budget = postBudget(inWindow, now);
  const ready = [...next.entries()].filter(([, t]) => t.nextAt <= now).sort((a, b) => a[1].nextAt - b[1].nextAt);
  const due: string[] = [];
  for (const [id, t] of ready) {
    if (budget <= 0) break;
    budget--;
    due.push(id);
    const attempt = t.attempt + 1;
    next.set(id, { attempt, nextAt: now + contactRequestResendDelay(attempt, rand()) });
  }
  let wakeAt: number | null = null;
  for (const t of next.values()) wakeAt = wakeAt === null ? t.nextAt : Math.min(wakeAt, t.nextAt);
  if (wakeAt !== null && due.length < ready.length) {
    // Held back by the rate: wake when the oldest post in the window has left
    // it (the posts of this tick count from now).
    wakeAt = Math.max(now + 1000, postSlotFreesAt([...inWindow, ...due.map(() => now)], now));
  }
  return { due, track: next, wakeAt };
}
