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
 *
 * 3882b: the schedule runs in the core (card 4, `core/src/cards/people/
 * resend.rs`); these are its adapters. The random draws stay here and go in
 * with the question, in the order the schedule takes them.
 */
import { peopleAsk, num } from "@/app/lib/core/people-core";

/**
 * The schedule's tables (4458z: read from the core, `resend.rs`, never held
 * here twice): the gaps between two resends of the same request (every 30 s for
 * 5 min, every minute up to 10, 5 min, then every 15 min — the last step
 * repeats; close at first because the person opens the app from the wake-up's
 * notice within minutes, 6682ai), the jitter each gap
 * is stretched or shortened by (so many senders do not knock in step), and the
 * posts per rolling minute the timer allows itself (well below the server's 10).
 */
export function contactRequestResendTables(): { steps: number[]; jitter: number; maxPerMin: number } {
  return peopleAsk("resend", { q: "tables" });
}

/** How many more posts the rolling minute allows at `now`. */
export function postBudget(recentPosts: readonly number[], now: number): number {
  return peopleAsk<{ budget: number }>("resend", { q: "budget", recent: [...recentPosts], now }).budget;
}

/** When the next post is allowed again: `now` if the minute still has room,
 *  else the moment the oldest post that fills it leaves the window. */
export function postSlotFreesAt(recentPosts: readonly number[], now: number): number {
  return peopleAsk<{ freesAt: number }>("resend", { q: "budget", recent: [...recentPosts], now }).freesAt;
}

/** Where one request stands in the schedule. `attempt` counts the resends done
 *  since the timer started (the connect drain is attempt 0). */
export interface ResendTrack {
  attempt: number;
  nextAt: number;
}

/** The gap before resend number `attempt + 1`. `rand` in [0, 1). */
export function contactRequestResendDelay(attempt: number, rand: number): number {
  return peopleAsk<number | null>("resend", { q: "delay", attempt: num(attempt), rand: num(rand) }) ?? Number.NaN;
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
 * @param rand     random source in [0, 1) for the jitter — drawn here as
 *                 often as the core says the tick takes, handed in in order
 */
export function planContactRequestResends(
  pending: readonly string[],
  track: ReadonlyMap<string, ResendTrack>,
  now: number,
  recentPosts: readonly number[],
  rand: () => number = Math.random,
): ResendPlan {
  type Plan = { due: string[]; track: [string, ResendTrack][]; wakeAt: number | null; need?: number };
  const ask = (rands: (number | string)[]) => peopleAsk<Plan>("resend", {
    q: "plan",
    pending: [...pending],
    track: [...track.entries()].map(([id, t]) => [id, num(t.attempt), num(t.nextAt)]),
    now,
    recent: [...recentPosts].filter((t) => Number.isFinite(t)),
    rands,
  });
  // The core says how many draws the tick takes; they are drawn here, in order.
  let plan = ask([]);
  if (plan.need) plan = ask(Array.from({ length: plan.need }, () => num(rand())));
  return {
    due: plan.due,
    track: new Map(plan.track.map(([id, t]) => [id, { attempt: t.attempt ?? Number.NaN, nextAt: t.nextAt ?? Number.NaN }])),
    wakeAt: plan.wakeAt,
  };
}
