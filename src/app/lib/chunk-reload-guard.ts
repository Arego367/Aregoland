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

/**
 * 6399: when the page last reloaded because its core kept trapping (a panic in
 * the core is a WebAssembly trap; a trap that leaves a lock of the core's own
 * held makes every later call trap too, and only a fresh page gives a fresh
 * module). `<ms> fired` at the reload, `<ms> seen` once the new page told it.
 */
const CORE_TRAP_RELOAD_MARKER = 'aregoland_core_trap_reload';
/** 6399: at most one reload for a trapping core in this span (a boot trap must not loop). */
export const CORE_TRAP_RELOAD_GAP_MS = 10 * 60_000;

/** 6399: may the page reload because its core keeps trapping? Sets the marker when it says yes. */
export function mayReloadForCoreTrap(now: number = Date.now()): boolean {
  try {
    const last = Number((sessionStorage.getItem(CORE_TRAP_RELOAD_MARKER) ?? '0').split(' ')[0]);
    if (Number.isFinite(last) && now - last < CORE_TRAP_RELOAD_GAP_MS) return false;
    sessionStorage.setItem(CORE_TRAP_RELOAD_MARKER, `${now} fired`);
    return true;
  } catch {
    return false;
  }
}

/** 6399: did a trapping core reload into this start? Answers its time (ms) once. */
export function takeCoreTrapReload(): number | null {
  try {
    const mark = sessionStorage.getItem(CORE_TRAP_RELOAD_MARKER) ?? '';
    if (!mark.endsWith(' fired')) return null;
    const at = Number(mark.split(' ')[0]);
    sessionStorage.setItem(CORE_TRAP_RELOAD_MARKER, `${at} seen`);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}
