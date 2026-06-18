// Tauri-Befehle des Plugins. Vom Frontend über `plugin:aregolandnative|<cmd>`
// aufgerufen (src/app/lib/native/bridge.ts). Tauri übersetzt die JS-camelCase-
// Argumente automatisch auf die snake_case-Rust-Parameter: {windowsJson} ->
// windows_json, {prefsJson} -> prefs_json (Aufgabe 497y).

use tauri::{AppHandle, Runtime};

use crate::models::{HardwareKeyResult, ShellInfo, SignatureResult};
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

/// Liefert den zuletzt bekannten FCM-Token (leerer String, wenn keiner da ist)
/// und stößt zugleich einen Refresh an — ein neu rotiertes Token kommt asynchron
/// als `fcmTokenChanged`-Plugin-Event ins JS (Aufgabe 497p). Desktop -> "".
#[tauri::command]
pub(crate) fn get_fcm_token<R: Runtime>(app: AppHandle<R>) -> Result<String> {
    app.aregolandnative().get_fcm_token()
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

// ── Hardware-Schlüssel (Aufgabe 497o) ────────────────────────────────────────
//
// AndroidKeyStore-Hardware-Schlüssel (ECDSA P-256, StrongBox bevorzugt, TEE-
// Fallback, mit Key-Attestation). PFLICHT für die Android-Anmeldung — ohne sie
// kann sich ein bestehendes Konto nicht mehr anmelden (CEO 497g/497j). Tauri
// übersetzt die JS-camelCase-Argumente automatisch: {attestationChallengeB64}
// -> attestation_challenge_b64, {dataB64} -> data_b64.

/// Prüft, ob unter dem Alias bereits ein Hardware-Schlüssel angelegt ist.
#[tauri::command]
pub(crate) fn has_hardware_key<R: Runtime>(app: AppHandle<R>, alias: String) -> Result<bool> {
    app.aregolandnative().has_hardware_key(alias)
}

/// Legt einen ECDSA-P-256-Schlüssel im AndroidKeyStore an (StrongBox bevorzugt,
/// TEE-Fallback) und gibt Public-Key (JWK), Attestation und Security-Level zurück.
#[tauri::command]
pub(crate) fn generate_hardware_key<R: Runtime>(
    app: AppHandle<R>,
    alias: String,
    attestation_challenge_b64: String,
) -> Result<HardwareKeyResult> {
    app.aregolandnative()
        .generate_hardware_key(alias, attestation_challenge_b64)
}

/// Signiert die übergebenen Bytes (Base64) mit dem Hardware-Schlüssel. Ergebnis
/// ist eine raw IEEE-P1363-Signatur (64 B r||s) als Base64.
#[tauri::command]
pub(crate) fn sign_with_hardware_key<R: Runtime>(
    app: AppHandle<R>,
    alias: String,
    data_b64: String,
) -> Result<SignatureResult> {
    app.aregolandnative().sign_with_hardware_key(alias, data_b64)
}

/// Entfernt den Hardware-Schlüssel-Eintrag (z.B. nach fehlgeschlagener Anmeldung).
#[tauri::command]
pub(crate) fn delete_hardware_key<R: Runtime>(app: AppHandle<R>, alias: String) -> Result<bool> {
    app.aregolandnative().delete_hardware_key(alias)
}
