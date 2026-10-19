/**
 * Keeps the screen on while the test run is shown (3461v): the test devices
 * stay open around the clock and are read from a distance (designer 3461q).
 * The browser drops the lock whenever the page is hidden, so it is taken again
 * when the page comes back. Where the Wake Lock API is missing, nothing
 * happens — the device's own screen timeout then holds.
 */

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

export function keepScreenAwake(): () => void {
  const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
  if (!wl) return () => {};
  let sentinel: WakeLockSentinelLike | null = null;
  let stopped = false;
  const take = () => {
    if (stopped || document.visibilityState !== 'visible') return;
    wl.request('screen').then(
      (s) => {
        if (stopped) void s.release();
        else sentinel = s;
      },
      () => {},
    );
  };
  document.addEventListener('visibilitychange', take);
  take();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', take);
    void sentinel?.release();
    sentinel = null;
  };
}
