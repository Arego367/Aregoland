/**
 * A timer that knows when the page stood still (3789).
 *
 * The Mac holds a visible WebKit page for ten seconds and more at a time
 * (3772: blocks of ~10, 20, 30, 42 and 55 s, both browsers on the Mac). A
 * timer due inside such a hold fires the moment the page runs again — in the
 * same breath as everything that queued meanwhile. The caller's ring timeout
 * was one of them: the callee had declined a second after the call went out,
 * the decline waited in the held page, and the ring timeout ran first, ended
 * the call and dropped the decline („kind2 hat nicht abgelehnt“, the caller's
 * steps ending at „Ring-Timeout (30s, nicht angenommen)“).
 *
 * So a timer that comes more than {@link HELD_LATE_MS} late gives the page
 * {@link HELD_GRACE_MS} first — a new timer, behind what queued during the
 * hold — and only then fires. It says how late it was, so the trail names a
 * held page instead of reading like a call nobody took.
 *
 * Pure (timer functions and clock injectable) — `tests/held-page-timer.smoke.mjs`.
 */

/** A timer this much late was held, not just busy for a moment. */
export const HELD_LATE_MS = 2_000;
/** What a held page gets to take its queued messages before the timer fires. */
export const HELD_GRACE_MS = 3_000;

type TimerFns = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
};

const defaultTimers: TimerFns = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

/**
 * Arms `fire` after `ms`. `fire` gets how late the first timer came (0 when on
 * time); `onHeld` is told the lateness when the grace starts. Returns the cancel.
 */
export function armHeldAwareTimer(
  ms: number,
  fire: (lateMs: number) => void,
  onHeld?: (lateMs: number) => void,
  timers: TimerFns = defaultTimers,
): () => void {
  const due = timers.now() + ms;
  let handle: unknown = timers.setTimeout(() => {
    const late = Math.max(0, timers.now() - due);
    if (late <= HELD_LATE_MS) { handle = null; fire(0); return; }
    onHeld?.(late);
    handle = timers.setTimeout(() => { handle = null; fire(late); }, HELD_GRACE_MS);
  }, ms);
  return () => {
    if (handle !== null) timers.clearTimeout(handle);
    handle = null;
  };
}

/** „, 41 s zu spät (Seite stand)“ for a held timer, nothing for one on time. */
export function lateText(lateMs: number): string {
  return lateMs > 0 ? `, ${Math.round(lateMs / 1000)} s zu spät (Seite stand)` : '';
}
