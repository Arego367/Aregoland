// Voice message length when the recording has no duration header (Chrome WebM).
//
// `<audio>.duration` is Infinity there until the browser has seen the end;
// `resolveMediaDuration` jumps past the end, takes the finite length from
// `durationchange` and puts the element back to the start.
//
// Run:  npx tsx tests/media-duration.smoke.mjs

import { resolveMediaDuration, isUsableDuration } from "../src/app/lib/media-duration.ts";

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  ok  ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

/**
 * A stand-in element: Infinity until seeked past the end, then the real length.
 * Seeks run like Chromium's — `seeking` until a later `seeked`, and the length
 * is told (`durationchange`) while the jump past the end is still running.
 * `frozen` marks a seek put into a running seek — what the old probe did and
 * what 4134b first took for the empty bar. Desktop Chromium was measured
 * afterwards NOT to freeze on it; the probe still waits, as no engine needs
 * a seek stacked into a running one.
 */
function fakeAudio(realLength, { headerKnown = false, neverTells = false } = {}) {
  const listeners = { durationchange: new Set(), timeupdate: new Set(), seeked: new Set() };
  let current = 0;
  const fire = (t) => listeners[t].forEach((f) => f());
  const el = {
    duration: headerKnown ? realLength : Infinity,
    seeks: [],
    seeking: false,
    frozen: false,
    get currentTime() { return current; },
    set currentTime(v) {
      if (el.seeking) el.frozen = true;
      el.seeks.push(v);
      el.seeking = true;
      current = Math.min(v, realLength);
      const pastEnd = !neverTells && v > realLength && !Number.isFinite(el.duration);
      queueMicrotask(() => {
        if (pastEnd) { el.duration = realLength; fire("durationchange"); }
        setTimeout(() => { el.seeking = false; fire("seeked"); }, 5);
      });
    },
    addEventListener(t, f) { listeners[t].add(f); },
    removeEventListener(t, f) { listeners[t].delete(f); },
    listenerCount: () => listeners.durationchange.size + listeners.timeupdate.size + listeners.seeked.size,
  };
  return el;
}

const known = fakeAudio(12.5, { headerKnown: true });
check("length from the header is taken as is", (await resolveMediaDuration(known)) === 12.5);
check("…without seeking", known.seeks.length === 0);

const webm = fakeAudio(7.3);
const d = await resolveMediaDuration(webm);
check("Infinity duration resolves to the real length", d === 7.3);
check("element is put back to the start", webm.currentTime === 0);
check("listeners are removed", webm.listenerCount() === 0);
check("put back only after the jump landed (no frozen element, 4134b)", !webm.frozen);
check("…and settled only once the way back landed too", !webm.seeking);

const mute = fakeAudio(4, { neverTells: true });
check("an element that never tells gives 0 after the timeout", (await resolveMediaDuration(mute, 50)) === 0);
await new Promise((r) => setTimeout(r, 20));
check("…and is reset too", mute.currentTime === 0 && mute.listenerCount() === 0);

check("isUsableDuration: Infinity no", !isUsableDuration(Infinity));
check("isUsableDuration: NaN no", !isUsableDuration(NaN));
check("isUsableDuration: 0 no", !isUsableDuration(0));
check("isUsableDuration: 3.2 yes", isUsableDuration(3.2));

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("media-duration: all ok");
