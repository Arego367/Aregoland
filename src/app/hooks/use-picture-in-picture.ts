/**
 * 5059b: is the Android app shown in its picture-in-picture window right now?
 *
 * The shell shrinks the call into the system's own picture-in-picture window
 * while the screen is shared and the person goes into another app
 * (MainActivity.screenShareRunning); its change arrives as the window event
 * `NATIVE_PIP_EVENT` `{active}`. Everywhere else (browser, PC, iPhone) it is
 * never true.
 */
import { useEffect, useState } from 'react';
import { NATIVE_PIP_EVENT } from '@/app/lib/native/bridge';

export function usePictureInPicture(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const on = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: unknown }>).detail;
      setActive(detail?.active === true);
    };
    window.addEventListener(NATIVE_PIP_EVENT, on);
    return () => window.removeEventListener(NATIVE_PIP_EVENT, on);
  }, []);
  return active;
}
