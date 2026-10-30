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
 *
 * The way back to the start waits for the jump to finish (4134b): Chromium
 * learns the length (`durationchange`) while the jump past the end is still
 * running, and the old probe put `currentTime = 0` into that running seek.
 * Now it is put back only after `seeked`, and the promise settles once that
 * second seek has landed too. (4134b first blamed that stacked seek for Aras'
 * empty bar; desktop Chromium was later measured to play fine with it — the
 * cause on his device is not proven by this.)
 */

/** The part of `HTMLMediaElement` this needs — lets the smoke test pass a stand-in. */
export interface DurationProbeTarget {
  duration: number;
  currentTime: number;
  seeking: boolean;
  addEventListener(type: ProbeEvent, fn: () => void): void;
  removeEventListener(type: ProbeEvent, fn: () => void): void;
}

type ProbeEvent = "durationchange" | "timeupdate" | "seeked";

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
    let length = 0;
    let rewinding = false;
    const events: ProbeEvent[] = ["durationchange", "timeupdate", "seeked"];
    const finish = (value: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const ev of events) el.removeEventListener(ev, check);
      resolve(value);
    };
    // Back to the start — only once the jump past the end has landed.
    const rewind = () => {
      rewinding = true;
      try { el.currentTime = 0; } catch { finish(length); return; }
      if (!el.seeking) finish(length);
    };
    const check = () => {
      if (rewinding) {
        if (!el.seeking) finish(length);
        return;
      }
      if (!length && isUsableDuration(el.duration)) length = el.duration;
      if (length && !el.seeking) rewind();
    };
    const timer = setTimeout(() => {
      if (!rewinding) {
        try { el.currentTime = 0; } catch { /* element gone */ }
      }
      finish(length);
    }, timeoutMs);
    for (const ev of events) el.addEventListener(ev, check);
    try {
      el.currentTime = SEEK_PAST_END;
    } catch {
      finish(0);
    }
  });
}
