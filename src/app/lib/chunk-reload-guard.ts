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
