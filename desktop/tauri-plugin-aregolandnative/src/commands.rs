// Tauri-Befehle des Plugins. Vom Frontend über `plugin:aregolandnative|<cmd>`
// aufgerufen (src/app/lib/native/bridge.ts). Tauri übersetzt die JS-camelCase-
// Argumente automatisch auf die snake_case-Rust-Parameter: {windowsJson} ->
// windows_json, {prefsJson} -> prefs_json (Aufgabe 497y).

use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime};

use crate::models::{
    FolderFile, FolderPicked,
    AutofillStatus, AutofillStoreResult, NewPasskeys, BatteryState, CallReadiness, NotifPermissionState, HardwareKeyResult, LocationFix, MediaBytesResult, PlaceName,
    MediaRangeResult, MirrorBlob, SetRemindersResult, ShellInfo, SignatureResult,
};
use crate::AregolandNativeExt;
use crate::Result;

/// Steckbrief der Hülle. Android -> Some(info), Desktop -> None (kein
/// Native-Shell). Das Frontend cacht das Ergebnis in initNativeBridge().
#[tauri::command]
pub(crate) fn shell_info<R: Runtime>(app: AppHandle<R>) -> Result<Option<ShellInfo>> {
    // 2952mm/3653d: this install's Keystore holds the keys of one world only —
    // the store app the real one's, the test app (its own install) the test world's.
    Ok(app.aregolandnative().shell_info()?.map(|info| ShellInfo { keystore_world_scoped: true, ..info }))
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

/// The install's wake key (3407): registered with the FCM token, the server
/// seals the kind of each wake-up under it so Google never reads it. Desktop -> "".
#[tauri::command]
pub(crate) fn get_push_wake_key<R: Runtime>(app: AppHandle<R>) -> Result<String> {
    app.aregolandnative().get_push_wake_key()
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

/// 2958: Notification texts of the page's language (JSON object keyed by the
/// string resource names) into app-private SharedPreferences. The FCM service
/// and the call notifiers use them while the app is closed, German otherwise.
#[tauri::command]
pub(crate) fn set_notif_texts<R: Runtime>(app: AppHandle<R>, texts_json: String) -> Result<()> {
    app.aregolandnative().set_notif_texts(texts_json)
}

/// 550q: Spiegelt die erlaubten Anruf-Pair-Rooms (Kontakte-only-Gate, Variante B)
/// in app-private SharedPreferences. Der FCM-Dienst prüft sie, bevor er am
/// gesperrten Gerät klingelt — ein Nicht-Kontakt wird still abgewiesen.
#[tauri::command]
pub(crate) fn set_call_contacts<R: Runtime>(app: AppHandle<R>, contacts_json: String) -> Result<()> {
    app.aregolandnative().set_call_contacts(contacts_json)
}

/// Spiegelt den Erinnerungs-Plan (Kennung, Titel, Zeitpunkt) in app-private
/// SharedPreferences und stellt daraus die Wecker der Plattform (Aufgabe 907) —
/// so kommt die Erinnerung ohne Netz, im Flugmodus und bei geschlossener App.
/// Bleibt auf dem Gerät. Die Antwort (`local`) sagt dem Frontend, ob die Hülle
/// selbst weckt; nur dann fällt die Zeitpunkt-Liste beim Server weg.
#[tauri::command]
pub(crate) fn set_reminders<R: Runtime>(
    app: AppHandle<R>,
    reminders_json: String,
) -> Result<SetRemindersResult> {
    app.aregolandnative().set_reminders(reminders_json)
}

/// 650a: Meldet, ob die Plattform-Berechtigungen für den Sperrbildschirm-Anruf
/// erteilt sind (Full-Screen-Intent ab Android 14, POST_NOTIFICATIONS ab Android
/// 13). Das Frontend bietet in den Anruf-Einstellungen das Nachholen an. Desktop
/// -> beide true.
#[tauri::command]
pub(crate) fn call_readiness<R: Runtime>(app: AppHandle<R>) -> Result<CallReadiness> {
    app.aregolandnative().call_readiness()
}

/// 650a: Öffnet die Android-14-Sonderseite „Vollbild-Benachrichtigungen" (bzw.
/// vor Android 14 die App-Detail-Einstellungen), damit der Nutzer die klingelnde
/// Anruf-Vollansicht über dem Sperrbildschirm erlauben kann. Desktop -> No-Op.
#[tauri::command]
pub(crate) fn open_full_screen_intent_settings<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().open_full_screen_intent_settings()
}

/// 956: Ist die App vom Akku-Sparen ausgenommen? Reines Nachsehen. Desktop -> true.
#[tauri::command]
pub(crate) fn battery_unrestricted<R: Runtime>(app: AppHandle<R>) -> Result<BatteryState> {
    app.aregolandnative().battery_unrestricted()
}

/// 956: Fragt den Nutzer, ob die App vom Akku-Sparen ausgenommen werden darf
/// (System-Dialog, sonst die System-Liste als Auffangnetz). Desktop -> No-Op.
#[tauri::command]
pub(crate) fn request_battery_unrestricted<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().request_battery_unrestricted()
}

/// 3412: Fragt POST_NOTIFICATIONS (Android 13+), wenn eine Benachrichtigungs-
/// Funktion zum ersten Mal genutzt wird — nie beim Start. Antwortet, ob sie
/// erteilt ist; steht sie schon, kommt kein Dialog. Desktop -> true.
#[tauri::command]
pub(crate) fn request_notification_permission<R: Runtime>(app: AppHandle<R>) -> Result<bool> {
    app.aregolandnative().request_notification_permission()
}

/// 3547: Wie steht die Benachrichtigungs-Erlaubnis — nur nachsehen, nie fragen.
/// Liest der Hinweis oben in den Benachrichtigungs-Einstellungen. Desktop -> granted.
#[tauri::command]
pub(crate) fn notification_permission_state<R: Runtime>(app: AppHandle<R>) -> Result<NotifPermissionState> {
    app.aregolandnative().notification_permission_state()
}

/// 3547: Öffnet die Benachrichtigungs-Seite dieser App in den Handy-Einstellungen
/// — der einzige Weg zurück nach einer Ablehnung. Desktop -> No-Op.
#[tauri::command]
pub(crate) fn open_notification_settings<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().open_notification_settings()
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

// ── Foto-Sicherung (Aufgabe 497ap) ────────────────────────────────────────────
//
// MediaStore-ContentObserver-Foto-Backup: neue Aufnahmen (Bilder/Videos) werden
// vom JS-Manager (photo-backup-manager.ts) verschlüsselt in den Aufnahmen-Ordner
// der eigenen Wolke hochgeladen. EISERNE REGEL: nichts läuft über den Server —
// die Bytes gehen direkt in die Nutzer-Wolke. Neu hinzugekommene Items kommen als
// `photoBackupBatch`-Plugin-Event ins JS; das Permission-Ergebnis als
// `photoBackupPermissionResult`-Event (beide auf window-Events gespiegelt).

/// True, wenn der MediaStore-Observer aktuell läuft (Activity-State).
#[tauri::command]
pub(crate) fn is_photo_backup_running<R: Runtime>(app: AppHandle<R>) -> Result<bool> {
    app.aregolandnative().is_photo_backup_running()
}

/// True, wenn die Lese-Permissions für Bilder/Videos erteilt sind
/// (READ_MEDIA_IMAGES+READ_MEDIA_VIDEO ab Android 13, sonst READ_EXTERNAL_STORAGE).
#[tauri::command]
pub(crate) fn has_media_permissions<R: Runtime>(app: AppHandle<R>) -> Result<bool> {
    app.aregolandnative().has_media_permissions()
}

/// Stößt die Laufzeit-Permission-Anfrage an. Das Ergebnis kommt asynchron als
/// `photoBackupPermissionResult`-Plugin-Event (fire-and-forget für das Frontend).
#[tauri::command]
pub(crate) fn request_media_permissions<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().request_media_permissions()
}

/// Ungefährer Standort über Androids LocationManager (Deckblatt 1185,
/// Support #108). Umgeht `navigator.geolocation`, das in der Tauri/wry-WebView
/// nie antwortet, weil wry für jede Anfrage eine Berechtigungs-Activity startet
/// (Begründung in android/.../AregolandLocation.kt).
///
/// Fehlschlag kommt als Grund-Text ("permission-denied" / "location-disabled" /
/// "no-provider" / "no-fix" / "timeout") — die App sagt dem Nutzer damit, WARUM
/// es nicht ging und wer es auflösen kann (P14). Koordinaten laufen nur bis zur
/// WebView und stehen in keinem Log (S2/R7).
#[tauri::command]
pub(crate) fn get_location<R: Runtime>(app: AppHandle<R>) -> Result<LocationFix> {
    app.aregolandnative().get_location()
}

/// The town of a coordinate through the phone's own lookup (3526). The caller
/// passes it coarse; it is never logged (S2/R7).
#[tauri::command]
pub(crate) fn reverse_geocode<R: Runtime>(
    app: AppHandle<R>,
    latitude: f64,
    longitude: f64,
    language: Option<String>,
) -> Result<PlaceName> {
    app.aregolandnative().reverse_geocode(latitude, longitude, language)
}

/// Observer einschalten. `include_existing=false` (Default) sichert nur neu
/// hinzukommende Aufnahmen ab einer Baseline; `true` auch den Bestand.
#[tauri::command]
pub(crate) fn enable_photo_backup<R: Runtime>(
    app: AppHandle<R>,
    include_existing: bool,
) -> Result<()> {
    app.aregolandnative().enable_photo_backup(include_existing)
}

/// Observer ausschalten (ContentObserver abmelden).
#[tauri::command]
pub(crate) fn disable_photo_backup<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().disable_photo_backup()
}

/// Liest die Bytes einer MediaStore-Aufnahme (content://media/...) und gibt sie
/// als Base64 zurück. ASYNC (GOTCHA): die Blobs können mehrere MB groß sein —
/// darum ein eigener async Plugin-Command statt der alten synchronen JS-Methode.
#[tauri::command]
pub(crate) fn read_media_item_bytes<R: Runtime>(
    app: AppHandle<R>,
    uri: String,
) -> Result<MediaBytesResult> {
    app.aregolandnative().read_media_item_bytes(uri)
}

/// Ein Ausschnitt `[offset, offset+length)` einer MediaStore-Aufnahme als
/// Base64 plus die Gesamtgröße (2916c) — große Videos gehen Stück für Stück
/// über die Brücke statt als ein riesiges Base64.
#[tauri::command]
pub(crate) fn read_media_item_range<R: Runtime>(
    app: AppHandle<R>,
    uri: String,
    offset: u64,
    length: u64,
) -> Result<MediaRangeResult> {
    app.aregolandnative().read_media_item_range(uri, offset, length)
}

// ── Handy-Galerie und Teilen (4317) ───────────────────────────────────────────
//
// On a child phone under Family Link every foreign picker can fall under an
// expired screen-time limit; the phone gallery reads the MediaStore itself and
// „Teilen" → „Aregoland" brings files from other apps into an inbox in the
// app's private storage. Android only; the PC answers empty.

/// A page of the phone's photos and videos, newest first:
/// `{ items, next, mode }`. `before` is the previous page's `next`.
#[tauri::command]
pub(crate) fn list_device_media<R: Runtime>(
    app: AppHandle<R>,
    before: Option<String>,
    limit: Option<u32>,
) -> Result<serde_json::Value> {
    app.aregolandnative().list_device_media(before, limit)
}

/// A small JPEG preview of a gallery item as Base64 (`""` when there is none).
#[tauri::command]
pub(crate) fn device_media_thumbnail<R: Runtime>(
    app: AppHandle<R>,
    uri: String,
    size: Option<u32>,
) -> Result<MediaBytesResult> {
    app.aregolandnative().device_media_thumbnail(uri, size)
}

/// How much of the gallery the app may read: `none` | `partial` | `full`.
#[tauri::command]
pub(crate) fn media_access_mode<R: Runtime>(app: AppHandle<R>) -> Result<String> {
    app.aregolandnative().media_access_mode()
}

/// Android's page of this app, where a refused permission is given again.
#[tauri::command]
pub(crate) fn open_app_settings<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().open_app_settings()
}

/// What other apps shared and waits in the inbox: `{ items }`.
#[tauri::command]
pub(crate) fn list_shared_files<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value> {
    app.aregolandnative().list_shared_files()
}

/// A piece `[offset, offset+length)` of a shared file, plus its whole size.
#[tauri::command]
pub(crate) fn read_shared_file_range<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    offset: u64,
    length: u64,
) -> Result<MediaRangeResult> {
    app.aregolandnative().read_shared_file_range(id, offset, length)
}

/// Remove a shared file from the inbox.
#[tauri::command]
pub(crate) fn remove_shared_file<R: Runtime>(app: AppHandle<R>, id: String) -> Result<()> {
    app.aregolandnative().remove_shared_file(id)
}

// ── Wetter-Widget (Aufgabe 497aq) ─────────────────────────────────────────────
//
// Homescreen-AppWidget über die Tauri-Brücke. Das Widget hat keinen localStorage-
// Zugriff — das Frontend spiegelt den aktiven Standort als JSON in app-private
// SharedPreferences, der WeatherWidgetProvider rendert von dort und holt Open-Meteo
// selbst (direkt vom Gerät, kein Server — eiserne Regel). Tauri übersetzt das
// JS-camelCase-Argument {locationJson} -> location_json. Desktop -> No-Op.

/// Spiegelt den aktiven Wetter-Standort (JSON) in app-private SharedPreferences;
/// leerer String entfernt ihn. Der Provider rendert von dort und holt Open-Meteo.
#[tauri::command]
pub(crate) fn set_weather_widget_location<R: Runtime>(
    app: AppHandle<R>,
    location_json: String,
) -> Result<()> {
    app.aregolandnative().set_weather_widget_location(location_json)
}

/// Stößt ein sofortiges Update aller installierten Wetter-Widgets an.
#[tauri::command]
pub(crate) fn refresh_weather_widget<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().refresh_weather_widget()
}

// ── Alltag-Widgets (Aufgabe 697) ─────────────────────────────────────────────
//
// Zwei Homescreen-AppWidgets („Heute" + „Monat") über die Tauri-Brücke. Das
// Frontend rechnet einen Alltag-Schnappschuss (Termine/Geburtstage/Aufgaben +
// Monats-Raster + aufgelöste Theme-Farben) aus localStorage und spiegelt ihn als
// JSON in app-private SharedPreferences; die Provider rendern von dort (kein
// Server — eiserne Regel). Tauri übersetzt {dataJson} -> data_json. Desktop -> No-Op.

/// Spiegelt den Alltag-Schnappschuss (JSON) in SharedPreferences; leerer String entfernt ihn.
#[tauri::command]
pub(crate) fn set_day_widget_data<R: Runtime>(
    app: AppHandle<R>,
    data_json: String,
) -> Result<()> {
    app.aregolandnative().set_day_widget_data(data_json)
}

/// Stößt ein sofortiges Update aller installierten Alltag-Widgets an.
#[tauri::command]
pub(crate) fn refresh_day_widget<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().refresh_day_widget()
}

// ── Anruf (Aufgabe 497s) ──────────────────────────────────────────────────────
//
// Kernstück: Anruf in der Tauri-Android-Hülle genau wie in der alten Kotlin-Hülle
// (Sperrbildschirm-Banner, echter Klingelton geloopt + Vibration, Aufwachen per
// FCM). Die native Klingel-Benachrichtigung zeigt der FCM-Dienst bei geschlossener
// App selbst; diese Befehle decken den Vordergrund-/Sperrbildschirm-Anruf der
// lebenden WebView ab. Native -> JS Ereignisse (callIncoming/callAccepted/
// callRejected) kommen als Plugin-Events ins JS (bridge.ts spiegelt sie auf
// window-Events). Tauri übersetzt {name} -> name. Desktop -> No-Op.

/// Startet den echten Standard-Geräte-Klingelton (geloopt) fürs In-App-Banner.
#[tauri::command]
pub(crate) fn start_ringtone<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().start_ringtone()
}

/// Stoppt den Klingelton (annehmen/ablehnen/Timeout).
#[tauri::command]
pub(crate) fn stop_ringtone<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().stop_ringtone()
}

/// Reicht den REIN LOKAL aufgelösten Anrufer-Namen an die System-Anruf-
/// Benachrichtigung + das Sperrbildschirm-Deckblatt nach (NIE aus dem Push, 440y).
#[tauri::command]
pub(crate) fn set_incoming_caller_name<R: Runtime>(app: AppHandle<R>, name: String) -> Result<()> {
    app.aregolandnative().set_incoming_caller_name(name)
}

/// Meldet, dass der Anruf-Screen der WebView sichtbar ist — native „Verbindung
/// wird aufgebaut"-Abdeckung über dem Sperrbildschirm entfernen (440am).
/// 669: `video` gibt den Anruf-Typ mit, damit der Anruf-Vordergrunddienst bei
/// Video-Anrufen den Kamera-FGS-Typ deklariert (sonst entzieht Android beim
/// Minimieren die Kamera und der Video-Anruf bricht ab).
#[tauri::command]
pub(crate) fn notify_call_screen_visible<R: Runtime>(
    app: AppHandle<R>,
    video: Option<bool>,
) -> Result<()> {
    app.aregolandnative()
        .notify_call_screen_visible(video.unwrap_or(false))
}

/// Meldet, dass der Anruf beendet ist — lief er über dem Sperrbildschirm, wieder
/// sperren (440am).
#[tauri::command]
pub(crate) fn notify_call_ended<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().notify_call_ended()
}

/// 509a: Räumt die native System-Anruf-Benachrichtigung weg, wenn die App im
/// Vordergrund ist (das In-App-Banner ist dann der alleinige Kanal). Über dem
/// Sperrbildschirm bleibt die native Anzeige — das prüft die native Seite selbst.
/// 538q: Optionaler `room` — der sichtbare Client beansprucht den Anruf-Raum kurz,
/// damit ein knapp danach eintreffender call-Push keine doppelte Benachrichtigung
/// postet (Race „Banner zuerst, Push danach").
#[tauri::command]
pub(crate) fn cancel_incoming_call_notification<R: Runtime>(
    app: AppHandle<R>,
    room: Option<String>,
) -> Result<()> {
    app.aregolandnative().cancel_incoming_call_notification(room)
}

/// 509f: Reicht den REIN LOKAL aufgelösten Anrufer-Namen an die bereits gepostete
/// „Verpasster Anruf"-Benachrichtigung nach (NIE aus dem Push). No-Op, wenn keine
/// Verpasst-Benachrichtigung gezeigt wird.
#[tauri::command]
pub(crate) fn notify_missed_call_caller<R: Runtime>(app: AppHandle<R>, name: String) -> Result<()> {
    app.aregolandnative().notify_missed_call_caller(name)
}

/// 746 (B3): Reicht den REIN LOKAL aus dem P2P-Inhalt aufgelösten Absender +
/// Vorschau an die schon gepostete generische Weck-Benachrichtigung des Typs
/// `kind` nach (ersetzt z.B. „Neue Nachricht" durch Absender + Vorschau). NIE aus
/// dem Push. No-Op, wenn für den Typ gerade keine Meldung steht.
#[tauri::command]
pub(crate) fn enrich_wakeup<R: Runtime>(
    app: AppHandle<R>,
    kind: String,
    title: Option<String>,
    body: Option<String>,
    target: Option<String>,
) -> Result<()> {
    app.aregolandnative().enrich_wakeup(kind, title, body, target)
}

/// 3495c: Nimmt die grobe Weck-Meldung des Typs `kind` zurück — die WebView hat
/// den Inhalt gesehen und es gibt nichts zu melden (stummer Chat, Ruhezeit,
/// Schalter aus). No-Op, sobald die Meldung angereichert ist.
#[tauri::command]
pub(crate) fn withdraw_wakeup<R: Runtime>(app: AppHandle<R>, kind: String) -> Result<()> {
    app.aregolandnative().withdraw_wakeup(kind)
}

/// 3495bs: Eine inhaltsfreie Zeile der Seite ins Geräte-Log (Android: logcat AregoPage).
#[tauri::command]
pub(crate) fn log_line<R: Runtime>(app: AppHandle<R>, line: String) -> Result<()> {
    app.aregolandnative().log_line(line)
}

/// 7285: plays the wake window on the app in front (Android, test mode); answers at once.
#[tauri::command]
pub(crate) fn wake_window_probe<R: Runtime>(app: AppHandle<R>, hidden_ms: u32) -> Result<()> {
    app.aregolandnative().wake_window_probe(hidden_ms)
}

/// 3495j: Auf einem anderen eigenen Gerät gelesen — die Nachrichten-Meldung
/// dieses Chats (`target`) geht; ohne Ziel alle, es ist nichts mehr ungelesen.
#[tauri::command]
pub(crate) fn clear_read_wakeup<R: Runtime>(app: AppHandle<R>, target: Option<String>) -> Result<()> {
    app.aregolandnative().clear_read_wakeup(target)
}

/// 3495cd: Die Schlüssel der stummen Chats (Paar-Räume, Gruppen-Kennungen) —
/// der FCM-Dienst zeigt für einen Weckruf, der nur sie nennt, keine Meldung.
#[tauri::command]
pub(crate) fn set_muted_chats<R: Runtime>(app: AppHandle<R>, muted_json: String) -> Result<()> {
    app.aregolandnative().set_muted_chats(muted_json)
}

/// 6216g: the one-ringtone probe of the test devices (CallRingProbe.kt) — answers its state as JSON.
#[tauri::command]
pub(crate) fn call_ring_probe<R: Runtime>(app: AppHandle<R>, step: String) -> Result<String> {
    app.aregolandnative().call_ring_probe(step)
}

/// 4998: the call diagnostics switch — the native call recorder writes only while it is on.
#[tauri::command]
pub(crate) fn set_call_diag<R: Runtime>(app: AppHandle<R>, on: bool) -> Result<()> {
    app.aregolandnative().set_call_diag(on)
}

/// Das Frontend ruft diesen Befehl nach dem Registrieren seiner window-Hörer
/// (Mount) — gepufferte Kaltstart-Anruf-Events ins JS spülen, künftige live.
#[tauri::command]
pub(crate) fn drain_pending_call_events<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().drain_pending_call_events()
}

/// 2037a: the WebView confirms that the target of a notification tap has
/// arrived — the shell clears its buffer and stops handing it out again on every
/// "ready". `tid` is the running number of the tap; it is only cleared while
/// that number is still the current one. Desktop -> no-op.
#[tauri::command]
pub(crate) fn ack_notification_target<R: Runtime>(app: AppHandle<R>, tid: f64) -> Result<()> {
    app.aregolandnative().ack_notification_target(tid)
}

/// 3529: The Android device back on the start page — the app goes to the
/// background as Android's own back would (moveTaskToBack). Desktop -> no-op.
#[tauri::command]
pub(crate) fn leave_app<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().leave_app()
}

/// 5059: screen share in calls (cards 4.135 / 6.25) — only the Kotlin shell
/// (native/android) captures the screen (MediaProjection); its shell info says
/// `screenCapture`. The Tauri app does not, so the page never asks it; asked
/// anyway, it answers „unavailable".
#[tauri::command]
pub(crate) fn screen_capture_start<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value> {
    let _ = app;
    Err(crate::Error::Other("screen_capture_unavailable".into()))
}

/// 5059: the next picture of the capture [`screen_capture_start`] opened — none here.
#[tauri::command]
pub(crate) fn screen_capture_frame<R: Runtime>(app: AppHandle<R>, token: String, after: f64) -> Result<serde_json::Value> {
    let _ = (app, token, after);
    Err(crate::Error::Other("screen_capture_ended".into()))
}

/// 5059: ends the capture [`screen_capture_start`] opened — nothing to end here.
#[tauri::command]
pub(crate) fn screen_capture_stop<R: Runtime>(app: AppHandle<R>, token: String) -> Result<()> {
    let _ = (app, token);
    Ok(())
}

/// 4193u: „Jetzt neu starten" on the phone — the process ends and the app
/// starts anew, so it serves the content bundle the downloader staged (the
/// running process stays pinned to the one it started with). Desktop -> no-op.
#[tauri::command]
pub(crate) fn restart_app<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().restart_app()
}

/// Setzt das Anruf-Ton-Routing über den nativen AudioManager (Aufgabe 504o):
/// `active=true` → Telefonat-Modus + Route (4470: `route` = bluetooth | wired |
/// earpiece | speaker, ohne Wahl die beste vorhandene; `speaker` nur noch für
/// alte Seiten); `active=false` → zurück auf Normal + Route frei. Antwortet mit
/// `{active, current, routes}`.
/// Web hat keine API dafür, darum nativ. Desktop -> No-Op.
#[tauri::command]
pub(crate) fn set_call_audio_mode<R: Runtime>(
    app: AppHandle<R>,
    active: bool,
    speaker: Option<bool>,
    route: Option<String>,
) -> Result<serde_json::Value> {
    app.aregolandnative().set_call_audio_mode(active, speaker.unwrap_or(false), route)
}

/// 2949be: seals one native IndexedDB mirror file with the AndroidKeyStore key
/// (`MirrorSealKey.kt`). Windows: DPAPI. Linux: the login keyring (3406c).
///
/// 3552: async and on a blocking thread. A plain command runs on the main
/// thread, and on Linux a locked keyring makes libsecret wait for its unlock
/// prompt — the whole window stood still until someone typed the password (the
/// Linux test VM after an automatic login sat frozen for an hour).
#[tauri::command]
pub(crate) async fn mirror_seal<R: Runtime>(app: AppHandle<R>, data_b64: String) -> Result<MirrorBlob> {
    off_main_thread(move || app.aregolandnative().mirror_seal(data_b64)).await
}

/// 2949be: opens a sealed mirror file; the error `mirror_key_gone` means it never
/// will on this device (key store reset) — the app then drops that file.
/// Off the main thread like `mirror_seal` (3552).
#[tauri::command]
pub(crate) async fn mirror_open<R: Runtime>(app: AppHandle<R>, data_b64: String) -> Result<MirrorBlob> {
    off_main_thread(move || app.aregolandnative().mirror_open(data_b64)).await
}

async fn off_main_thread<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| crate::Error::Other(format!("mirror_task_failed: {e}")))?
}

/// 597j: the copy Android's autofill service fills from (`AutofillVault.kt`):
/// a JSON list of the vault's entries. Desktop: nothing to store, `stored: false`.
#[tauri::command]
pub(crate) fn set_autofill_items<R: Runtime>(app: AppHandle<R>, items_json: String) -> Result<AutofillStoreResult> {
    app.aregolandnative().set_autofill_items(items_json)
}

/// 597j: is Aregoland the chosen autofill service, is there a screen lock, does a copy lie.
#[tauri::command]
pub(crate) fn autofill_status<R: Runtime>(app: AppHandle<R>) -> Result<AutofillStatus> {
    app.aregolandnative().autofill_status()
}

/// 597j: opens Android's autofill-service choice with Aregoland preselected.
#[tauri::command]
pub(crate) fn open_autofill_settings<R: Runtime>(app: AppHandle<R>) -> Result<bool> {
    app.aregolandnative().open_autofill_settings()
}

/// 597cw: the copy Android's passkey provider signs from (`PasskeyVault.kt`):
/// a JSON list of the vault's passkeys. Same answer as `set_autofill_items`
/// (`error` is `autofill_no_screen_lock` without a secure screen lock). `wipe`:
/// the account is gone here — the copy and the new ones not yet taken go too.
#[tauri::command]
pub(crate) fn set_passkeys<R: Runtime>(app: AppHandle<R>, items_json: String, wipe: bool) -> Result<AutofillStoreResult> {
    app.aregolandnative().set_passkeys(items_json, wipe)
}

/// 597cw: the passkeys the provider made since the last call, for the vault.
#[tauri::command]
pub(crate) fn take_new_passkeys<R: Runtime>(app: AppHandle<R>) -> Result<NewPasskeys> {
    app.aregolandnative().take_new_passkeys()
}

/// 597cw: is Aregoland a chosen passkey provider, is there a screen lock, does a copy lie.
#[tauri::command]
pub(crate) fn passkey_status<R: Runtime>(app: AppHandle<R>) -> Result<AutofillStatus> {
    app.aregolandnative().passkey_status()
}

/// 597cw: opens Android's choice of passkey providers.
#[tauri::command]
pub(crate) fn open_passkey_settings<R: Runtime>(app: AppHandle<R>) -> Result<bool> {
    app.aregolandnative().open_passkey_settings()
}

/// 597ay: full screen brightness while the vault's show view is open (`on`), back
/// to the system's own when it closes. `false` where the shell cannot.
#[tauri::command]
pub(crate) fn set_full_brightness<R: Runtime>(app: AppHandle<R>, on: bool) -> Result<bool> {
    app.aregolandnative().set_full_brightness(on)
}

/// Melder für ein natives Plugin-Ereignis anmelden (`addPluginListener` im JS).
///
/// WARUM DAS HIER STEHEN MUSS: Tauri weist einen Plugin-Befehl ab, den das
/// Plugin nicht deklariert hat („the message is not handled when the plugin
/// exists and the command does not"). `addPluginListener` ruft genau diesen
/// Befehl — er fehlte, also schlug JEDE Melder-Anmeldung fehl und die ganze
/// Brücke Hülle→WebView war tot: kein `pushWakeup`, kein `notificationClicked`
/// (Tap auf eine Meldung tat nichts), kein `userUnlocked`, kein
/// `callNativeDiag` (darum blieb die Empfangs-Seite der Diagnose leer).
/// Die Gegenstelle ist die `registerListener`-Methode der Tauri-Basisklasse
/// `Plugin` auf der Kotlin-Seite — sie existierte immer, war nur nie erreichbar.
#[tauri::command]
pub(crate) fn register_listener<R: Runtime>(
    app: AppHandle<R>,
    event: String,
    handler: Channel,
) -> Result<()> {
    app.aregolandnative().register_listener(event, handler)
}

/// Gegenstück zu [`register_listener`] — meldet einen Melder wieder ab
/// (`PluginListener.unregister()` im JS).
#[tauri::command]
pub(crate) fn remove_listener<R: Runtime>(
    app: AppHandle<R>,
    event: String,
    channel_id: u32,
) -> Result<()> {
    app.aregolandnative().remove_listener(event, channel_id)
}

// ── Ordner-Abgleich (4239, Karte 10 10.61) ───────────────────────────────────
//
// The folder hands of the Android app (android/.../FolderHands.kt) under the
// names and answers of the PC shell's host commands (desktop/src-tauri/src/
// folder_sync.rs), so the page's shell (src/app/lib/nest/folder-shell-desktop.ts)
// differs only in the prefix. A root is the URI of a tree the person picked in
// the system's folder picker; Android keeps it as a persisted permission and
// refuses every other place. Desktop: the PC shell has its own host commands —
// these answer "android_only".

/// The picked folders (also: does this app know folder sync at all).
#[tauri::command]
pub(crate) fn folder_roots<R: Runtime>(app: AppHandle<R>) -> Result<Vec<String>> {
    app.aregolandnative().folder_roots()
}

/// The system's folder picker (ACTION_OPEN_DOCUMENT_TREE); None = cancelled.
#[tauri::command]
pub(crate) fn folder_pick<R: Runtime>(app: AppHandle<R>) -> Result<Option<FolderPicked>> {
    app.aregolandnative().folder_pick()
}

/// The folder no longer synced: the app lets go of its permission (nothing in it changes).
#[tauri::command]
pub(crate) fn folder_forget<R: Runtime>(app: AppHandle<R>, root: String) -> Result<()> {
    app.aregolandnative().folder_forget(root)
}

/// Every file below the root, recursively.
#[tauri::command]
pub(crate) fn folder_list<R: Runtime>(app: AppHandle<R>, root: String) -> Result<Vec<FolderFile>> {
    app.aregolandnative().folder_list(root)
}

/// One short stamp of the listing — the watch's re-scan (SAF has no file events).
#[tauri::command]
pub(crate) fn folder_stamp<R: Runtime>(app: AppHandle<R>, root: String) -> Result<String> {
    app.aregolandnative().folder_stamp(root)
}

/// A piece of a file as base64.
#[tauri::command]
pub(crate) fn folder_read_chunk<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
    offset: u64,
    len: u64,
) -> Result<String> {
    app.aregolandnative().folder_read_chunk(root, path, offset, len)
}

/// A piece into `<file>.aregoland-teil` (the first piece starts it anew).
#[tauri::command]
pub(crate) fn folder_write_chunk<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
    data_b64: String,
    append: bool,
) -> Result<()> {
    app.aregolandnative().folder_write_chunk(root, path, data_b64, append)
}

/// The whole part file takes the file's place.
#[tauri::command]
pub(crate) fn folder_write_done<R: Runtime>(app: AppHandle<R>, root: String, path: String) -> Result<()> {
    app.aregolandnative().folder_write_done(root, path)
}

/// A file goes (gone already = fine); folders left empty above it go too.
#[tauri::command]
pub(crate) fn folder_remove<R: Runtime>(app: AppHandle<R>, root: String, path: String) -> Result<()> {
    app.aregolandnative().folder_remove(root, path)
}

/// Free bytes of the root's volume (StorageStatsManager); None = not measured.
#[tauri::command]
pub(crate) fn folder_free_space<R: Runtime>(app: AppHandle<R>, root: String) -> Result<Option<u64>> {
    app.aregolandnative().folder_free_space(root)
}

// ── 7169: files the page saves (Android, PhoneSaves.kt) ──────────────────────
//
// Android's WebView drops a page's downloads; the page hands the bytes over in
// pieces instead (src/app/lib/native/saves.ts). Desktop: `android_only`.

/// A new file in the phone's download folder; the answer names the save.
#[tauri::command]
pub(crate) fn save_begin<R: Runtime>(app: AppHandle<R>, name: String, mime: String) -> Result<String> {
    app.aregolandnative().save_begin(name, mime)
}

/// The next piece (base64).
#[tauri::command]
pub(crate) fn save_chunk<R: Runtime>(app: AppHandle<R>, id: String, data_b64: String) -> Result<()> {
    app.aregolandnative().save_chunk(id, data_b64)
}

/// The file is whole; the answer is its folder's name.
#[tauri::command]
pub(crate) fn save_done<R: Runtime>(app: AppHandle<R>, id: String) -> Result<String> {
    app.aregolandnative().save_done(id)
}

/// The file goes again.
#[tauri::command]
pub(crate) fn save_drop<R: Runtime>(app: AppHandle<R>, id: String) -> Result<()> {
    app.aregolandnative().save_drop(id)
}

/// Opens the phone's list of downloads.
#[tauri::command]
pub(crate) fn save_folder_open<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.aregolandnative().save_folder_open()
}
