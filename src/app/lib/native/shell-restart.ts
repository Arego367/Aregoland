/**
 * Restarting the desktop shell without a second running app (4980).
 *
 * THE FINDING. In the Windows shell the person taps „Neu starten" (a new web
 * part lies ready, 3327/4193p) and the new window shows „Aregoland ist in
 * einem anderen Fenster offen" for 12–15 s, although only one window is open.
 * Aras' diagnosis of 15.11.2026 (#261, PC shell 0.0.59) shows it twice in a
 * row: starts waiting 12.6 s and 14.9 s for the app lock (`app-instance.ts`),
 * and the page that had asked for the restart still writing its log 8 s AFTER
 * the new page had begun to load. The shell process ends on a restart, but its
 * page does not end with it: WebView2's own browser process outlives the shell
 * for a while, the new shell joins that same browser process (same data
 * folder), and the old page goes on running there — holding the lock, and
 * still writing the store. The lock did its job: it kept the new page from
 * reading a store the old one was still writing.
 *
 * THE ANSWER is to end the app's page BEFORE the shell restarts, not after.
 * The page that wants the restart goes to this address instead of calling the
 * restart itself. Leaving the page is an ordinary navigation: `pagehide`
 * writes what is collected (as on every reload), the browser frees the lock
 * when the document is gone, and no app code runs any more. The page at this
 * address loads no app, takes no lock, touches no store — it only asks the
 * shell to restart (`main.tsx`). However long the browser process then keeps
 * it, the new window finds the lock free.
 *
 * No import of its own: `main.tsx` asks {@link isShellRestartPage} before the
 * instance claim, and the start bundle grows by these lines only (P10).
 */

/** The address marker of the page that only restarts the shell. */
export const SHELL_RESTART_MARK = "shell-restart";

/** Whether this page was opened to restart the shell (and nothing else). */
export function isShellRestartPage(): boolean {
  return new URLSearchParams(window.location.search).has(SHELL_RESTART_MARK);
}

/**
 * Leave the running app for the restart page. `replace`: there is no way back
 * to it. The app's page ends here; the restart follows from the next page.
 */
export function leaveForShellRestart(): void {
  window.location.replace(`/?${SHELL_RESTART_MARK}`);
}

/**
 * On the restart page: ask the shell to restart. Where it cannot (a browser,
 * a shell without the process plugin), the app starts again here — the same
 * as the reload that stood there before.
 */
export async function restartShellFromHere(): Promise<void> {
  try {
    const proc = await import("@tauri-apps/plugin-process");
    await proc.relaunch();
  } catch {
    window.location.replace("/");
  }
}
