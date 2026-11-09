/**
 * A long chat draws only its newest messages (4433e, card 0 App Module 0.1.118
 * „Long lists draw what is near").
 *
 * A chat keeps its whole history on the device, and the chat screen used to
 * draw every message of it at once — a few thousand bubbles on the slow phone
 * before the chat stood. Now it draws the newest {@link TAIL_WINDOW_STEP} and
 * the next ones when the person scrolls near the top (a sentinel above the
 * oldest drawn message, one screen ahead).
 *
 * - **The place is held by hand.** Messages put in above would push what the
 *   person reads down; the hook keeps the distance from the bottom of the
 *   list the same across the commit (`useLayoutEffect`, before the frame is
 *   drawn). WebKit (the Mac and iPhone apps) has no scroll anchoring of its
 *   own, so leaving it to the browser would make the chat jump there.
 * - **A jump reaches every message.** `reveal(id)` draws down to a message
 *   that is not drawn yet (search, a marked message, a deep link) before the
 *   caller scrolls to it.
 * - **A short chat is drawn whole,** as before: up to one step nothing changes.
 * - **New messages** come at the bottom and are always drawn; the window only
 *   ever grows while the chat stays open, and starts again on another chat.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** How many messages are drawn at first and added per step. */
export const TAIL_WINDOW_STEP = 100;

export interface TailWindow<T> {
  /** The drawn part, oldest first. */
  shown: T[];
  /** How many older ones are not drawn yet. */
  hiddenCount: number;
  /** Put on an element right above the oldest drawn message. */
  sentinelRef: (el: HTMLElement | null) => void;
  /** Draw down to this message; true when it had been hidden (the caller waits a frame). */
  reveal: (id: string) => boolean;
}

/** Where the drawn part starts, for `count` drawn of `total` (pure; the smoke holds it). */
export function tailStart(total: number, count: number): number {
  return Math.max(0, total - Math.max(0, count));
}

/** How many to draw so that index `index` is in, with a step of air above it. */
export function countToReveal(total: number, index: number, step: number = TAIL_WINDOW_STEP): number {
  if (index < 0) return 0;
  return Math.min(total, total - index + Math.floor(step / 2));
}

export function useTailWindow<T extends { id: string }>(
  items: T[],
  resetKey: string,
  scrollRef: RefObject<HTMLElement | null>,
): TailWindow<T> {
  const [count, setCount] = useState(TAIL_WINDOW_STEP);
  // Another chat starts with the newest step again.
  const [keyFor, setKeyFor] = useState(resetKey);
  if (keyFor !== resetKey) {
    setKeyFor(resetKey);
    setCount(TAIL_WINDOW_STEP);
  }

  const start = tailStart(items.length, count);
  const hiddenCount = start;

  // The distance from the bottom, taken right before more is drawn above.
  const holdRef = useRef<number | null>(null);
  const grow = useCallback((next: number) => {
    const area = scrollRef.current;
    if (area) holdRef.current = area.scrollHeight - area.scrollTop;
    setCount((c) => Math.max(c, next));
  }, [scrollRef]);

  useLayoutEffect(() => {
    const hold = holdRef.current;
    const area = scrollRef.current;
    holdRef.current = null;
    if (hold === null || !area) return;
    area.scrollTop = area.scrollHeight - hold;
  }, [count, scrollRef]);

  const [sentinel, setSentinel] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!sentinel || hiddenCount === 0) return;
    if (typeof IntersectionObserver === "undefined") { grow(items.length); return; }
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) grow(count + TAIL_WINDOW_STEP);
    }, { root: scrollRef.current, rootMargin: "100% 0px 0px 0px" });
    obs.observe(sentinel);
    return () => obs.disconnect();
  }, [sentinel, hiddenCount, count, items.length, grow, scrollRef]);

  const reveal = useCallback((id: string): boolean => {
    const index = items.findIndex((m) => m.id === id);
    if (index < 0 || index >= tailStart(items.length, count)) return false;
    grow(countToReveal(items.length, index));
    return true;
  }, [items, count, grow]);

  return { shown: start === 0 ? items : items.slice(start), hiddenCount, sentinelRef: setSentinel, reveal };
}
