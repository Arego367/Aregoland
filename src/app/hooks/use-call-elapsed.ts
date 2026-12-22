/**
 * 6765 — the seconds a call has been running, counted from the moment it began
 * (`getActiveSince()` of the call's manager), never from the life of the view.
 *
 * A counter of the view's own started again at 00:00 when the call screen was
 * mounted anew mid-call (a house call when its window became wide), and fell
 * behind while the browser slowed the page's timers in the background.
 */
import { useEffect, useState } from 'react';

const secondsSince = (since: number | null) => (since === null ? 0 : Math.max(0, Math.floor((Date.now() - since) / 1000)));

export function useCallElapsed(activeSince: number | null): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (activeSince === null) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [activeSince]);
  return secondsSince(activeSince);
}

/** A call screen mounted onto a running call shows the microphone and camera as they are, `none` while there is no track yet. */
export function trackIsOff(track: MediaStreamTrack | undefined, none: boolean): boolean {
  return track ? !track.enabled : none;
}
