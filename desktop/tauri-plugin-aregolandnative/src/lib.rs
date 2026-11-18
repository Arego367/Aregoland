// Aregoland-Native-Brücke — Tauri-2-Plugin (Aufgabe 497y, Deckblatt 497).
//
// Native Hälfte zur Frontend-Brücke (497n, src/app/lib/native/bridge.ts): das
// Frontend ruft die Befehle bereits über Tauri-IPC (`plugin:aregolandnative|*`);
// dieses Plugin führt sie auf Android wirklich aus. Auf Desktop liefert der
// desktop.rs-Stub bewusst „kein Android-Shell" (shell_info -> None), damit der
// PC-Tauri (wie heute) NICHT als Native-Shell erkannt wird und der PC-Build
// sauber durchkompiliert.
//
// Befehle (Parität zur alten window.AregoNative-Brücke):
//   shell_info       — Steckbrief (platform/applicationId/versionCode …)
//   open_play_store  — market://-Deep-Link auf den eigenen Play-Store-Eintrag
//   set_quiet_hours  — Ruhezeit-Fenster in app-private SharedPreferences spiegeln
//   set_notif_prefs  — Master-Schalter (push/messages/calls/sounds) spiegeln
//   set_notif_texts  — notification texts of the page language (2958)
//   *_hardware_key   — AndroidKeyStore-Hardware-Schlüssel (ECDSA P-256, Aufgabe
//                      497o): has/generate/sign/delete — PFLICHT für die Anmeldung
//   get_fcm_token    — FCM-Wecksignal (Aufgabe 497p): zuletzt bekanntes Token +
//                      Refresh; rotiertes Token/Weckruf kommen als Plugin-Events
//                      `fcmTokenChanged`/`pushWakeup` ins JS (inhaltslos).
//   get_push_wake_key — the install's wake key (3407), registered with the token;
//                      the kind of a wake-up travels sealed under it.
//   *_photo_backup / *_media_* — Foto-Sicherung (Aufgabe 497ap): MediaStore-
//                      ContentObserver; neue Aufnahmen kommen als `photoBackupBatch`-
//                      Event, das Permission-Ergebnis als `photoBackupPermissionResult`-
//                      Event ins JS. read_media_item_bytes ist async (Base64-Blobs).
//   *_ringtone / set_incoming_caller_name / notify_call_* / drain_pending_call_events
//                    — Anruf (Aufgabe 497s): Klingelton, Sperrbildschirm-Deckblatt,
//                      Anrufer-Name (NIE aus Push). callIncoming/callAccepted/
//                      callRejected kommen als Plugin-Events ins JS. Die native
//                      Klingel-Benachrichtigung am gesperrten Gerät zeigt der
//                      FCM-Dienst selbst (IncomingCallNotifier).
//
// Plugin-Name "aregolandnative" == Konstante TAURI_NATIVE_PLUGIN im Frontend.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

mod commands;
mod error;
mod models;

#[cfg(desktop)]
mod desktop;
#[cfg(desktop)]
mod mirror_seal;
#[cfg(mobile)]
mod mobile;

pub use error::{Error, Result};
pub use models::ShellInfo;

#[cfg(desktop)]
use desktop::AregolandNative;
#[cfg(mobile)]
use mobile::AregolandNative;

/// Zugriff auf die plattform-spezifische Implementierung über jeden Manager
/// (AppHandle/App/Window). In den `#[tauri::command]`-Funktionen genutzt.
pub trait AregolandNativeExt<R: Runtime> {
    fn aregolandnative(&self) -> &AregolandNative<R>;
}

impl<R: Runtime, T: Manager<R>> AregolandNativeExt<R> for T {
    fn aregolandnative(&self) -> &AregolandNative<R> {
        self.state::<AregolandNative<R>>().inner()
    }
}

/// In desktop/src-tauri/src/lib.rs als `.plugin(tauri_plugin_aregolandnative::init())`
/// einbinden — auf ALLEN Plattformen. Auf Android registriert das Setup das
/// Kotlin-Plugin, auf Desktop den No-Op-Stub.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("aregolandnative")
        .invoke_handler(tauri::generate_handler![
            commands::shell_info,
            commands::open_play_store,
            commands::get_fcm_token,
            commands::get_push_wake_key,
            commands::set_quiet_hours,
            commands::set_notif_prefs,
            commands::set_notif_texts,
            commands::set_call_contacts,
            commands::set_reminders,
            commands::call_readiness,
            commands::open_full_screen_intent_settings,
            commands::battery_unrestricted,
            commands::request_battery_unrestricted,
            commands::request_notification_permission,
            commands::notification_permission_state,
            commands::open_notification_settings,
            commands::has_hardware_key,
            commands::generate_hardware_key,
            commands::sign_with_hardware_key,
            commands::delete_hardware_key,
            commands::is_photo_backup_running,
            commands::has_media_permissions,
            commands::request_media_permissions,
            commands::get_location,
            commands::reverse_geocode,
            commands::enable_photo_backup,
            commands::disable_photo_backup,
            commands::read_media_item_bytes,
            commands::read_media_item_range,
            commands::list_device_media,
            commands::device_media_thumbnail,
            commands::media_access_mode,
            commands::open_app_settings,
            commands::list_shared_files,
            commands::read_shared_file_range,
            commands::remove_shared_file,
            commands::set_weather_widget_location,
            commands::refresh_weather_widget,
            commands::set_day_widget_data,
            commands::refresh_day_widget,
            commands::start_ringtone,
            commands::stop_ringtone,
            commands::set_incoming_caller_name,
            commands::notify_call_screen_visible,
            commands::notify_call_ended,
            commands::cancel_incoming_call_notification,
            commands::notify_missed_call_caller,
            commands::enrich_wakeup,
            commands::withdraw_wakeup,
            commands::clear_read_wakeup,
            commands::set_muted_chats,
            commands::set_call_diag,
            commands::log_line,
            commands::drain_pending_call_events,
            commands::ack_notification_target,
            commands::leave_app,
            commands::restart_app,
            commands::screen_capture_start,
            commands::screen_capture_frame,
            commands::screen_capture_stop,
            // Ohne diese beiden schlaegt jede addPluginListener-Anmeldung fehl
            // und die Brücke Hülle→WebView ist komplett tot (siehe commands.rs).
            commands::register_listener,
            commands::remove_listener,
            commands::set_call_audio_mode,
            commands::mirror_seal,
            commands::mirror_open,
            commands::set_autofill_items,
            commands::autofill_status,
            commands::open_autofill_settings,
            commands::set_passkeys,
            commands::take_new_passkeys,
            commands::passkey_status,
            commands::open_passkey_settings,
            commands::set_full_brightness,
            commands::folder_roots,
            commands::folder_pick,
            commands::folder_forget,
            commands::folder_list,
            commands::folder_stamp,
            commands::folder_read_chunk,
            commands::folder_write_chunk,
            commands::folder_write_done,
            commands::folder_remove,
            commands::folder_free_space,
        ])
        .setup(|app, api| {
            #[cfg(mobile)]
            let aregolandnative = mobile::init(app, api)?;
            #[cfg(desktop)]
            let aregolandnative = desktop::init(app, api)?;
            app.manage(aregolandnative);
            Ok(())
        })
        .build()
}
