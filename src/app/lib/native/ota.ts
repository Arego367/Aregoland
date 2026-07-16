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

/** Version, die der NÄCHSTE Start der Hülle serviert (Zeiger, sonst Embed-Basis). */
export async function otaStagedVersion(): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return (await invoke<string | null>("ota_staged_version")) ?? null;
  } catch {
    return null;
  }
}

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
