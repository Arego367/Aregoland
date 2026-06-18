// Tauri-Befehle des Plugins. Vom Frontend über `plugin:aregolandnative|<cmd>`
// aufgerufen (src/app/lib/native/bridge.ts). Tauri übersetzt die JS-camelCase-
// Argumente automatisch auf die snake_case-Rust-Parameter: {windowsJson} ->
// windows_json, {prefsJson} -> prefs_json (Aufgabe 497y).

use tauri::{AppHandle, Runtime};

use crate::models::ShellInfo;
use crate::AregolandNativeExt;
use crate::Result;

/// Steckbrief der Hülle. Android -> Some(info), Desktop -> None (kein
/// Native-Shell). Das Frontend cacht das Ergebnis in initNativeBridge().
#[tauri::command]
pub(crate) fn shell_info<R: Runtime>(app: AppHandle<R>) -> Result<Option<ShellInfo>> {
    app.aregolandnative().shell_info()
}

/// Öffnet den eigenen Play-Store-Eintrag (market://, Fallback Web-URL).
#[tauri::command]
pub(crate) fn open_play_store<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().open_play_store()
}

/// Spiegelt die scharfen Ruhezeit-Fenster (JSON-Array) in app-private
/// SharedPreferences. Liegt brach, bis der FCM-Dienst (497p) sie liest.
#[tauri::command]
pub(crate) fn set_quiet_hours<R: Runtime>(app: AppHandle<R>, windows_json: String) -> Result<()> {
    app.aregolandnative().set_quiet_hours(windows_json)
}

/// Spiegelt die Master-Schalter (push/messages/calls/sounds, JSON-Objekt) in
/// app-private SharedPreferences. Liegt brach, bis der FCM-Dienst (497p) sie liest.
#[tauri::command]
pub(crate) fn set_notif_prefs<R: Runtime>(app: AppHandle<R>, prefs_json: String) -> Result<()> {
    app.aregolandnative().set_notif_prefs(prefs_json)
}
