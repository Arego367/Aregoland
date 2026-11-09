/**
 * Is this element near the view? (4433d, 0 App Module 0.1.117 „Bytes only near the view")
 *
 * A list of pictures reads each picture's bytes from the device's storage and
 * decodes them. With a long list that is many reads nobody looks at — on a slow
 * phone exactly the stutter when a screen opens. So a list tile asks first
 * whether it is near the view (one screen above or below) and only then reads.
 *
 * - **Sticky:** once near, it stays near. Scrolling back and forth reads nothing
 *   twice and the picture never disappears again under the finger.
 * - **One observer per page,** shared by every tile — a moment window with a
 *   few hundred tiles does not make a few hundred observers.
 * - **Without IntersectionObserver** (very old WebView) everything counts as
 *   near: the list behaves as before, it does not stay empty.
 *
 * Not near is NOT „not on this device": a caller that is not near yet shows
 * the empty surface it shows while it reads, never the „liegt nicht auf diesem
 * Gerät" sentence (0.1.69).
 */

import { useCallback, useState } from "react";

/** One screen above and below: a tile is read shortly before it scrolls in. */
export const NEAR_VIEW_MARGIN = "100% 0px";

type Wake = () => void;

let shared: IntersectionObserver | null = null;
const waiting = new Map<Element, Wake>();

function observer(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!shared) {
    shared = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const wake = waiting.get(entry.target);
        waiting.delete(entry.target);
        shared?.unobserve(entry.target);
        wake?.();
      }
    }, { rootMargin: NEAR_VIEW_MARGIN });
  }
  return shared;
}

/** Test seam: how many elements still wait to come near. */
export function nearViewWaitingCount(): number {
  return waiting.size;
}

/**
 * `[ref, near]` — put `ref` on the tile's outer element; `near` turns true once
 * it came within one screen of the view and stays true. `enabled: false`
 * (the tile needs no bytes, e.g. a text moment) observes nothing.
 */
export function useNearView<T extends Element = HTMLElement>(enabled = true): [(el: T | null) => void, boolean] {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  const ref = useCallback((el: T | null) => {
    if (!el || !enabled) return;
    const obs = observer();
    if (!obs) { setNear(true); return; }
    // A callback ref is called with null on unmount; an element that left
    // the page before it came near is forgotten by the sweep below.
    waiting.set(el, () => setNear(true));
    obs.observe(el);
    releaseLater(el);
  }, [enabled]);
  return [ref, near];
}

/**
 * Forget an element that left the page before it ever came near — without
 * this a long scrolled-past list would keep every removed tile in the map.
 */
function releaseLater(el: Element) {
  pendingCheck.add(el);
  if (sweepTimer !== null) return;
  sweepTimer = setTimeout(sweep, 5_000);
}

const pendingCheck = new Set<Element>();
let sweepTimer: ReturnType<typeof setTimeout> | null = null;

function sweep() {
  sweepTimer = null;
  for (const el of pendingCheck) {
    if (!waiting.has(el)) { pendingCheck.delete(el); continue; }
    if (!el.isConnected) {
      waiting.delete(el);
      shared?.unobserve(el);
      pendingCheck.delete(el);
    }
  }
  if (pendingCheck.size > 0) sweepTimer = setTimeout(sweep, 5_000);
}
