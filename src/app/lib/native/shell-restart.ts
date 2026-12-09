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
 * a shell without the process plugin, a refused call), the app starts again here — the same
 * as the reload that stood there before.
 */
export async function restartShellFromHere(): Promise<void> {
  try {
    // 6141: the shell's own call, not the plugin's module. On the Linux app
    // the restart page's `import("@tauri-apps/plugin-process")` failed —
    // „TypeError: Importing a module script failed" (diagnosis report of the
    // Linux VM, 09.12 21:46Z), although the chunk lay in the bundle — and the
    // catch below reloaded the page in the same process: the person stayed on
    // the old version for days. The plugin module is only this one line over
    // the shell's injected `invoke`; calling it directly leaves nothing to load.
    const shell = (window as { __TAURI_INTERNALS__?: { invoke?: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__;
    if (typeof shell?.invoke !== "function") throw new Error("no shell to restart");
    await shell.invoke("plugin:process|restart");
  } catch (err) {
    noteShellRestartFailure(err);
    window.location.replace("/");
  }
}

/**
 * 6141: the Linux app (AppImage) came back from the restart page onto the same
 * process — „Jetzt neu starten" reloaded the page, the process kept serving the
 * bundle it started with, and the person stayed on an old version for days
 * without knowing it. The refusal was swallowed, so nobody could say why. It is
 * kept for the life of this process (session storage ends with it — a real
 * restart clears it) and stands in the head of every diagnosis report
 * ({@link shellRestartFailureLine}). Only the error's own text, nothing of the
 * person; it never leaves the device except inside a report the person sends.
 */
const SHELL_RESTART_FAILED = "aregoland_shell_restart_failed";

function noteShellRestartFailure(err: unknown): void {
  try {
    const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const prior = Number(JSON.parse(sessionStorage.getItem(SHELL_RESTART_FAILED) ?? "{}").times ?? 0);
    sessionStorage.setItem(
      SHELL_RESTART_FAILED,
      JSON.stringify({ at: new Date().toISOString(), error: text.slice(0, 300), times: prior + 1 }),
    );
  } catch {
    // No session storage — the reload below still happens.
  }
}

/**
 * The diagnosis head's line for a restart this process could not do, `null`
 * when it never failed (6141).
 */
export function shellRestartFailureLine(): string | null {
  try {
    const raw = sessionStorage.getItem(SHELL_RESTART_FAILED);
    if (!raw) return null;
    const { at, error, times } = JSON.parse(raw) as { at?: string; error?: string; times?: number };
    return `Neustart der Hülle gescheitert (${times ?? 1}×, zuletzt ${at ?? "?"}): ${error ?? "?"}`;
  } catch {
    return null;
  }
}
