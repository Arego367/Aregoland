import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * 6735: the controls of a running video call hide after a while — but never
 * away from a keyboard or a screen reader. Any key anywhere, and any focus
 * inside the call, brings them back; while focus sits inside the call they
 * stay. The layer itself stays in the page while hidden (CallControlsLayer),
 * so Tab and a screen reader still reach every button.
 */
export function useCallControlsAutoHide(
  containerRef: RefObject<HTMLElement | null>,
  autoHide: boolean,
  delayMs: number,
): { visible: boolean; show: () => void } {
  const [visible, setVisible] = useState(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setVisible(true);
    if (!autoHide) return;
    const arm = () => {
      timerRef.current = setTimeout(() => {
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        const el = containerRef.current;
        // Focus inside the call (a button of the controls): keep them. 6755:
        // not for the scrolling tiles merely tapped, a tap focuses them too.
        const tapped = !!active?.matches('[data-call-tiles]:not(:focus-visible)');
        // 6766: nor for the call window itself, which takes the focus when it opens.
        // 6864: a menu of the bar takes the focus out of the call while it is open.
        const menuOpen = !!el?.querySelector('[aria-haspopup="menu"][aria-expanded="true"]');
        if (menuOpen || (el && active && active !== document.body && active !== el && !tapped && el.contains(active))) {
          arm();
          return;
        }
        timerRef.current = null;
        setVisible(false);
      }, delayMs);
    };
    arm();
  }, [autoHide, delayMs, containerRef]);

  useEffect(() => {
    show();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [show]);

  useEffect(() => {
    if (!autoHide || typeof document === 'undefined') return;
    const onKey = () => show();
    const onFocusIn = (e: FocusEvent) => {
      const el = containerRef.current;
      if (el && e.target instanceof Node && el.contains(e.target)) show();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }, [autoHide, show, containerRef]);

  return { visible, show };
}
