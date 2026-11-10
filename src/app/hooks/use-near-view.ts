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
 * - **One observer per scroll box,** shared by its tiles — a moment window
 *   with a few hundred tiles does not make a few hundred observers. Against
 *   the box, not the page: the browser clips a tile to its box before the
 *   margin counts, so against the page a boxed list read only what was
 *   already in view (4433ab).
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

// One observer per scroll box (null = the page itself). A tile is clipped to
// its scroll box before the observer's margin counts, so against the page
// the margin did nothing for a list in its own box — the tile was read only
// once it was already in view (4433ab). Against its own box, „one screen
// ahead" is one box height ahead.
const observers = new Map<Element | null, IntersectionObserver>();
const waiting = new Map<Element, { wake: Wake; obs: IntersectionObserver }>();

/** The nearest ancestor that scrolls vertically, or null for the page. */
export function scrollBoxOf(el: Element): Element | null {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if (y === "auto" || y === "scroll" || y === "overlay") return p;
  }
  return null;
}

function observer(box: Element | null): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  let obs = observers.get(box);
  if (!obs) {
    const made = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const w = waiting.get(entry.target);
        waiting.delete(entry.target);
        made.unobserve(entry.target);
        w?.wake();
      }
    }, { root: box, rootMargin: NEAR_VIEW_MARGIN });
    observers.set(box, made);
    obs = made;
  }
  return obs;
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
    const obs = observer(typeof getComputedStyle === "function" ? scrollBoxOf(el) : null);
    if (!obs) { setNear(true); return; }
    // A callback ref is called with null on unmount; an element that left
    // the page before it came near is forgotten by the sweep below.
    waiting.set(el, { wake: () => setNear(true), obs });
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
      waiting.get(el)?.obs.unobserve(el);
      waiting.delete(el);
      pendingCheck.delete(el);
    }
  }
  if (pendingCheck.size > 0) sweepTimer = setTimeout(sweep, 5_000);
}
