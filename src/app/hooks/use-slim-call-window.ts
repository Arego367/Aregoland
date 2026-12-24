import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * 6864: windows too low for the call's usual header and button bar — split
 * screen on a phone, or a phone held sideways in a browser that shows its bar.
 */
const SLIM_WINDOW = '(max-width: 580px) and (max-height: 500px), (max-height: 360px)';

/**
 * Is the window this call is drawn in such a low one? Asked of the window the
 * element stands in, and drawn anew at every change of its size, so whoever
 * measures the bar (`callBarMenuKeys`) does it on the new width at once.
 */
export function useSlimCallWindow(ref: RefObject<HTMLElement | null>, callState: string): boolean {
  const [slim, setSlim] = useState(() => window.matchMedia(SLIM_WINDOW).matches);
  const [, setSizes] = useState(0);
  useLayoutEffect(() => {
    const view = ref.current?.ownerDocument.defaultView;
    if (!view) return;
    const read = () => {
      setSlim(view.matchMedia(SLIM_WINDOW).matches);
      setSizes((n) => n + 1);
    };
    setSlim(view.matchMedia(SLIM_WINDOW).matches);
    view.addEventListener('resize', read);
    return () => view.removeEventListener('resize', read);
    // The call window comes and goes with the state.
  }, [ref, callState]);
  return slim;
}
