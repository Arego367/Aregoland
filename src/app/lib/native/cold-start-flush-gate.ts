/**
 * The door in front of the shell's "frontend is ready" call (cover sheet 2037a).
 *
 * WHY a door: every "ready" makes the shell hand out its WHOLE buffer again —
 * buffered call events, the native call trace, held-back wake-ups and the target
 * of a tapped notification. Once per occasion is exactly right ("the WebView is
 * new, it may have missed something"). It must never hang on the render clock,
 * though: in Support #129 an effect that re-ran on every render called in 123
 * times in 13 minutes while the line was flapping, and the shell's 120-second
 * buffer went out every single time — 38 deliveries of the same notification
 * tap. The web side's de-dup swallowed the jumps, but the work ran anyway, and
 * every replayed wake-up drove the next render.
 *
 * Leading AND trailing edge:
 *  • an occasion after quiet runs IMMEDIATELY. An accepted call must not be
 *    delayed — the shell is waiting for the WebView to answer.
 *  • a burst collapses to one run per `gapMs`, and the last occasion is caught
 *    up at the end of the lock. None is lost, none repeats.
 *
 * Its own module so the rule is measurable without a native shell: inside
 * `bridge.ts` it would sit behind `hasTauriAndroidShell()`, and no test run
 * would ever reach it — it would measure that there is no shell and call that
 * green.
 */
export interface ColdStartFlushGate {
  /** One occasion. Runs now, or is put on the end of the lock. */
  request(): void;
  /** Drop everything (tests, teardown). */
  reset(): void;
}

export function createColdStartFlushGate(
  run: () => void,
  gapMs: number,
  now: () => number = Date.now,
): ColdStartFlushGate {
  let lastAt = Number.NEGATIVE_INFINITY;
  let trailing: ReturnType<typeof setTimeout> | null = null;

  return {
    request() {
      // A catch-up run is already booked — this occasion is covered by it.
      if (trailing !== null) return;
      const since = now() - lastAt;
      if (since >= gapMs) {
        lastAt = now();
        run();
        return;
      }
      trailing = setTimeout(() => {
        trailing = null;
        lastAt = now();
        run();
      }, gapMs - since);
    },
    reset() {
      if (trailing !== null) clearTimeout(trailing);
      trailing = null;
      lastAt = Number.NEGATIVE_INFINITY;
    },
  };
}
