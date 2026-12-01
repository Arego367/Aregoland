/**
 * The one-reload brake for a code piece that cannot be loaded (moved out of
 * `screen-chunks.ts` in 2912 so the boot loader `main.tsx` can share it without
 * pulling the screen list and its imports into the entry).
 *
 * The case: after an update the server only has the NEW hashed file names; the
 * old ones answer 404. A page still running the old build only knows the old
 * names. A fresh start fetches the new `index.html` and with it the new names.
 *
 * Two brakes against a reload loop:
 *  - Only with network. Without it a restart brings nothing and only takes the
 *    running session away.
 *  - At most once per build. The marker carries the build it was set under: the
 *    old build reloads once, and if the new build fails again it also gets
 *    exactly one try. After that the person sees an explanation instead of a
 *    blinking page.
 */

declare const __BUILD_COMMIT__: string;

/** Marker that a reload for a missing piece already happened. */
const RELOAD_MARKER = 'aregoland_chunk_reload';

const buildCommit = (): string =>
  typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'unknown';

/** May the page reload once because a piece could not be loaded? Sets the marker when it says yes. */
export function mayReloadForMissingChunk(): boolean {
  try {
    if (navigator.onLine === false) return false;
    if (sessionStorage.getItem(RELOAD_MARKER) === buildCommit()) return false;
    sessionStorage.setItem(RELOAD_MARKER, buildCommit());
    return true;
  } catch {
    // No session storage: rather not reload at all than reload without a brake.
    return false;
  }
}

/** 4156: when the last reload for a HUNG piece happened (ms, session storage). */
const STALL_RELOAD_MARKER = 'aregoland_chunk_stall_reload';
/** 4156: at most one reload for a hung piece in this span. */
export const STALL_RELOAD_GAP_MS = 10 * 60_000;

/**
 * May the page reload because a piece hangs — its fetch neither came nor
 * failed? A hang can come back after any network stall, so the brake is a
 * time gap rather than once per build. Sets the marker when it says yes.
 */
export function mayReloadForStalledChunk(now: number = Date.now()): boolean {
  try {
    if (navigator.onLine === false) return false;
    const last = Number(sessionStorage.getItem(STALL_RELOAD_MARKER) ?? '0');
    if (Number.isFinite(last) && now - last < STALL_RELOAD_GAP_MS) return false;
    sessionStorage.setItem(STALL_RELOAD_MARKER, String(now));
    return true;
  } catch {
    return false;
  }
}

/** 5681: the stamp the test world's boot watchdog (public/boot-watchdog.js) leaves at its reload. */
const BOOT_WATCHDOG_MARKER = 'aregoland_boot_watchdog';

/**
 * 5681: did the boot watchdog reload into this start? Answers its time (ms)
 * once and keeps the stamp — it is the watchdog's brake — marked as seen.
 */
export function takeBootWatchdogReload(): number | null {
  try {
    const mark = sessionStorage.getItem(BOOT_WATCHDOG_MARKER) ?? '';
    if (!mark.endsWith(' fired')) return null;
    const at = Number(mark.split(' ')[0]);
    sessionStorage.setItem(BOOT_WATCHDOG_MARKER, `${at} seen`);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}
