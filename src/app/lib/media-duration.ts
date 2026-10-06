/**
 * The real length of a recorded voice message.
 *
 * Chrome's MediaRecorder writes WebM without a duration in the header. The
 * `<audio>` element then reports `duration === Infinity` after
 * `loadedmetadata`, and every player built on it shows „0:00", a slider with
 * maximum 0 and seeking that does nothing. The browser only learns the length
 * once it has seen the end of the stream.
 *
 * The known way to make it look: jump far past the end. The element seeks to
 * the real end, fires `durationchange` with the finite length, and is then put
 * back to the start. Nothing is played and nothing is heard — the jump happens
 * on a paused element before the user pressed play.
 *
 * Works on any element with a finite length too: there it simply returns it.
 */

/** The part of `HTMLMediaElement` this needs — lets the smoke test pass a stand-in. */
export interface DurationProbeTarget {
  duration: number;
  currentTime: number;
  addEventListener(type: "durationchange" | "timeupdate", fn: () => void): void;
  removeEventListener(type: "durationchange" | "timeupdate", fn: () => void): void;
}

/** Far past any recording's end (the value the trick is known by). */
const SEEK_PAST_END = 1e101;
/** If the element never tells, give up rather than hang. */
const PROBE_TIMEOUT_MS = 5000;

/** A usable length: finite and above zero. */
export function isUsableDuration(d: number): boolean {
  return Number.isFinite(d) && d > 0;
}

/**
 * Resolves the element's length in seconds; 0 when it cannot be learned.
 * Call it after `loadedmetadata`.
 */
export function resolveMediaDuration(el: DurationProbeTarget, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<number> {
  if (isUsableDuration(el.duration)) return Promise.resolve(el.duration);
  return new Promise<number>((resolve) => {
    let done = false;
    const finish = (value: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeEventListener("durationchange", check);
      el.removeEventListener("timeupdate", check);
      try { el.currentTime = 0; } catch { /* element gone */ }
      resolve(value);
    };
    const check = () => {
      if (isUsableDuration(el.duration)) finish(el.duration);
    };
    const timer = setTimeout(() => finish(0), timeoutMs);
    el.addEventListener("durationchange", check);
    el.addEventListener("timeupdate", check);
    try {
      el.currentTime = SEEK_PAST_END;
    } catch {
      finish(0);
    }
  });
}
