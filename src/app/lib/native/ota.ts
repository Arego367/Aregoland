/**
 * Aregoland — OTA-Brücke zur eingebetteten Hülle (Aufgabe 799).
 *
 * Dünne Wrapper um die Rust-Kommandos des OTA-Downloaders
 * (`desktop/src-tauri/src/ota_downloader.rs`). Außerhalb der Tauri-Hülle
 * (Browser/PWA) liefern beide `null` — dort gibt es keinen OTA-Weg, Updates
 * laufen über den Service-Worker (2.9.2). Fehler werden verschluckt (`null`):
 * der Auto-Updater behandelt „unbekannt" wie „nichts gestaged" und versucht es
 * beim nächsten Poll erneut.
 */

import { isTauri } from "@/app/lib/tauri-bridge";
import { getShellInfo, invokeNativePlugin } from "@/app/lib/native/bridge";
import { leaveForShellRestart } from "@/app/lib/native/shell-restart";

/**
 * Downloader-Lauf anstoßen (Manifest → signiertes Bundle → Stage) und die
 * danach gestagte Version zurückgeben. Kann dauern (Download läuft synchron im
 * Command); nie ein Doppel-Download — läuft schon eine Prüfung, kommt der
 * aktuelle Stand sofort zurück.
 */
export async function otaCheckNow(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return (await invoke<string | null>("ota_check_now")) ?? null;
  } catch {
    return null;
  }
}

/**
 * Restart the desktop shell so it serves the bundle the downloader staged
 * (3327). A page reload is not enough: `ota_assets` pins the running process
 * to the version it started with, so a reload serves the old bundle again and
 * the update screen comes straight back. Uses the process plugin the shell
 * already carries for the installer restart (`process:allow-restart`), so it
 * works on every shell already installed — asked from the restart page, after
 * this page has ended (4980, `shell-restart.ts`). `false` = no restart possible
 * here (browser, or the mobile shell without its restart command).
 */
export async function otaRestartShell(): Promise<boolean> {
  if (!isTauri()) return false;
  // 4193u: the phone app has no process plugin; a phone app that reports
  // `selfRestart` ends its process and starts anew through its own command.
  // An older phone app cannot — `false`, and the caller reloads as before.
  const shell = getShellInfo();
  if (shell) {
    if (!shell.selfRestart) return false;
    try {
      await invokeNativePlugin<void>("restart_app");
      return true;
    } catch {
      return false;
    }
  }
  // 4980: not the restart itself — the app's page ends first (navigation to
  // the restart page, which asks the shell). A restart from here left this
  // page running on in WebView2's browser process, holding the app lock, and
  // the new window said „in einem anderen Fenster offen" for 12–15 s.
  // Where the shell cannot restart, the restart page starts the app again.
  leaveForShellRestart();
  return true;
}
