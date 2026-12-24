/**
 * A swipe inside a window while the on-screen keyboard is open (task 6882).
 *
 * WHAT GOES WRONG WITHOUT IT. The keyboard lies over the page, so the page is taller
 * than what can be seen of it — and a swipe may push the page up by that much. The
 * window goes with it: search field and close cross leave the screen at the top.
 *   - Android does it when the touched spot cannot scroll, or its list is at the end.
 *   - iOS also does it on a list that CAN scroll: it picks list or page anew for each
 *     swipe. Measured on an iPhone SE (iOS 18.7, 24.12.2026): the same swipe on the same
 *     list scrolled it once and pushed the page the next time; `overscroll-behavior`,
 *     `touch-action` and moving the list off its edge changed nothing about that.
 *
 * WHAT IT DOES. Only while the keyboard is open, and only for one finger moving mostly
 * up or down: the page never gets the swipe. Where the list can take it, Android scrolls
 * it as always; on iOS it is scrolled from here, run-out included. Two fingers (zoom),
 * sideways swipes and taps stay with the browser.
 *
 * The second line of defence is `--visible-top` (`keyboard-inset.ts`): if the page is
 * pushed all the same, the window follows the visible area.
 */
import { keyboardOpen } from './keyboard-inset';

/** WebKit on iPhone and iPad — the only engine that knows this property. */
const isTouchWebKit = (): boolean =>
  typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none');

/** Share of the speed left after each millisecond — the platform's own value. */
const DECAY_PER_MS = 0.998;
/** Below this speed (px per ms) the run-out ends. */
const MIN_SPEED = 0.02;
/** A finger resting this long before it lifts throws nothing. */
const REST_MS = 80;

/** The nearest element around `target`, up to and including `root`, that can scroll up or down. */
function scrollBoxOf(target: EventTarget | null, root: HTMLElement): HTMLElement | null {
  let node = target instanceof Element ? target : null;
  while (node) {
    if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1) {
      const flow = getComputedStyle(node).overflowY;
      if (flow === 'auto' || flow === 'scroll') return node;
    }
    if (node === root) return null;
    node = node.parentElement;
  }
  return null;
}

/**
 * Keeps swipes that start in `root` away from the page. Returns the undo.
 * `isOpen` is for the test run, which has no real keyboard.
 */
export function keepSwipesInWindow(root: HTMLElement, isOpen: () => boolean = keyboardOpen): () => void {
  let box: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let lastAt = 0;
  let speed = 0;
  /** null = this touch is not judged yet, false = it is the browser's. */
  let ours: boolean | null = false;
  let frame = 0;
  /** This touch caught a running list: it only stops it and presses nothing. */
  let caught = false;

  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  const onStart = (e: TouchEvent) => {
    caught = frame !== 0;
    stop();
    speed = 0;
    ours = e.touches.length === 1 && isOpen() ? null : false;
    if (ours === false) return;
    box = scrollBoxOf(e.target, root);
    startX = e.touches[0].clientX;
    startY = lastY = e.touches[0].clientY;
    lastAt = e.timeStamp;
  };

  const onMove = (e: TouchEvent) => {
    if (e.touches.length !== 1) ours = false;
    if (ours === false) return;
    const { clientX, clientY } = e.touches[0];
    if (ours === null) {
      const dx = Math.abs(clientX - startX);
      const dy = clientY - startY;
      if (dx > Math.abs(dy)) {
        ours = false;
        return;
      }
      if (box && !isTouchWebKit()) {
        const room = dy < 0 ? box.scrollHeight - box.clientHeight - box.scrollTop : box.scrollTop;
        if (room > 1) {
          ours = false;
          return;
        }
      }
      ours = true;
    }
    if (e.cancelable) e.preventDefault();
    const step = lastY - clientY;
    const ms = Math.max(1, e.timeStamp - lastAt);
    speed = 0.4 * speed + 0.6 * (step / ms);
    lastY = clientY;
    lastAt = e.timeStamp;
    if (box) box.scrollTop += step;
  };

  const onEnd = (e: TouchEvent) => {
    if (ours === null && caught && e.cancelable) e.preventDefault();
    if (ours !== true || !box) return;
    ours = false;
    if (e.type === 'touchcancel' || e.timeStamp - lastAt > REST_MS) return;
    const list = box;
    let at = performance.now();
    // `scrollTop` may round; the run-out keeps its own exact place.
    let place = list.scrollTop;
    const run = (now: number) => {
      const ms = Math.min(50, Math.max(0, now - at));
      at = now;
      place += speed * ms;
      speed *= DECAY_PER_MS ** ms;
      const max = list.scrollHeight - list.clientHeight;
      list.scrollTop = place;
      frame = Math.abs(speed) > MIN_SPEED && place > 0 && place < max ? requestAnimationFrame(run) : 0;
    };
    frame = requestAnimationFrame(run);
  };

  root.addEventListener('touchstart', onStart, { passive: true });
  root.addEventListener('touchmove', onMove, { passive: false });
  root.addEventListener('touchend', onEnd, { passive: false });
  root.addEventListener('touchcancel', onEnd, { passive: true });
  return () => {
    stop();
    root.removeEventListener('touchstart', onStart);
    root.removeEventListener('touchmove', onMove);
    root.removeEventListener('touchend', onEnd);
    root.removeEventListener('touchcancel', onEnd);
  };
}
