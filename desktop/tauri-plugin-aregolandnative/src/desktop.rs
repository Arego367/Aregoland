// Desktop-Stub (Windows/Mac/Linux). Auf Desktop gibt es keine Android-Hülle —
// shell_info liefert bewusst None, damit der PC-Tauri NICHT als Native-Shell
// erkannt wird (das Frontend behandelt PC-Tauri wie heute als Nicht-nativ). Die
// übrigen Befehle sind No-Ops; das Frontend ruft sie auf Desktop ohnehin nicht
// (es prüft vorher hasTauriAndroidShell()). Wichtig: dieser Stub MUSS sauber
// kompilieren, sonst bricht der PC-Build (Aufgabe 497y / 497x).
//
// Der Wrapper hält den AppHandle<R> statt PhantomData<R>: AppHandle ist auf
// jeder Runtime Send + Sync, PhantomData<R> dagegen nur, wenn R selbst
// Send + Sync ist — was tauri::Runtime nicht garantiert. Mit PhantomData
// scheiterten app.manage()/state() am Send-+-Sync-Bound und der GESAMTE
// Desktop-Build (Linux + Windows) brach (Aufgabe 497ab). AppHandle erfüllt den
// Bound auf allen Plattformen und spiegelt das Mobil-Pendant (PluginHandle<R>).

use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::{
    FolderFile, FolderPicked,
    AutofillStatus, AutofillStoreResult, NewPasskeys, BatteryState, CallReadiness, NotifPermissionState, HardwareKeyResult, MediaBytesResult, MediaRangeResult,
    MirrorBlob, SetRemindersResult, ShellInfo, SignatureResult,
};
use crate::Error;

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<AregolandNative<R>> {
    Ok(AregolandNative(app.clone()))
}

/// Desktop-Wrapper. Hält den AppHandle (Send + Sync) statt PhantomData<R>; das
/// Feld wird von den No-Op-Stubs nicht gelesen (daher dead_code erlaubt).
#[allow(dead_code)]
pub struct AregolandNative<R: Runtime>(AppHandle<R>);

impl<R: Runtime> AregolandNative<R> {
    pub fn shell_info(&self) -> crate::Result<Option<ShellInfo>> {
        Ok(None)
    }

    pub fn open_play_store(&self) -> crate::Result<()> {
        Ok(())
    }

    // FCM gibt es nur auf Android (Google-Push). Auf Desktop kein Token; das
    // Frontend ruft get_fcm_token hier ohnehin nicht auf (fcmAvailable ist nur
    // im Android-Plugin true). Leerer String = „kein Token".
    pub fn get_fcm_token(&self) -> crate::Result<String> {
        Ok(String::new())
    }

    // 3407: no FCM on desktop, so no wake key either.
    pub fn get_push_wake_key(&self) -> crate::Result<String> {
        Ok(String::new())
    }

    // 3653d: the desktop shell keeps nothing of the test world in the plugin.
    pub fn forget_test_world(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_quiet_hours(&self, _windows_json: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_notif_prefs(&self, _prefs_json: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_notif_texts(&self, _texts_json: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_call_contacts(&self, _contacts_json: String) -> crate::Result<()> {
        Ok(())
    }

    // Den Erinnerungs-Plan spiegelt nur die Android-Hülle (sie stellt daraus
    // ihre eigenen Wecker). Auf dem PC gibt es dafür noch keinen
    // Betriebssystem-Wecker — `local: false` sagt dem Frontend ehrlich: „ich
    // wecke hier nicht selbst".
    pub fn set_reminders(&self, _reminders_json: String) -> crate::Result<SetRemindersResult> {
        Ok(SetRemindersResult { local: false })
    }

    // Desktop-Anrufe laufen ohnehin in der offenen App (kein Sperrbildschirm-
    // Full-Screen nötig) — beide Berechtigungen als „erteilt" melden.
    pub fn call_readiness(&self) -> crate::Result<CallReadiness> {
        Ok(CallReadiness {
            full_screen_intent: true,
            post_notifications: true,
        })
    }

    pub fn open_full_screen_intent_settings(&self) -> crate::Result<()> {
        Ok(())
    }

    // 956: Akku-Sparen gibt es auf dem PC nicht — die App gilt als ausgenommen,
    // und es gibt nichts zu fragen.
    pub fn battery_unrestricted(&self) -> crate::Result<BatteryState> {
        Ok(BatteryState { unrestricted: true })
    }

    pub fn request_battery_unrestricted(&self) -> crate::Result<()> {
        Ok(())
    }

    // 3412: der PC fragt die Benachrichtigungs-Erlaubnis nicht über die Hülle.
    pub fn request_notification_permission(&self) -> crate::Result<bool> {
        Ok(true)
    }

    // 3547: dito — der PC liest die Erlaubnis über die Web-API, nicht hier.
    pub fn notification_permission_state(&self) -> crate::Result<NotifPermissionState> {
        Ok(NotifPermissionState { state: "granted".into() })
    }

    pub fn open_notification_settings(&self) -> crate::Result<()> {
        Ok(())
    }

    // Hardware-Schlüssel gibt es nur auf Android (AndroidKeyStore). Auf Desktop
    // ruft das Frontend diese Befehle nie auf (es prüft vorher hasTauriAndroidShell()
    // bzw. die gecachte ShellInfo). Die Stubs müssen nur sauber kompilieren.
    pub fn has_hardware_key(&self, _alias: String) -> crate::Result<bool> {
        Ok(false)
    }

    pub fn generate_hardware_key(
        &self,
        _alias: String,
        _attestation_challenge_b64: String,
    ) -> crate::Result<HardwareKeyResult> {
        Err(Error::Other("hardware_keystore_unavailable".into()))
    }

    pub fn sign_with_hardware_key(
        &self,
        _alias: String,
        _data_b64: String,
    ) -> crate::Result<SignatureResult> {
        Err(Error::Other("hardware_keystore_unavailable".into()))
    }

    pub fn delete_hardware_key(&self, _alias: String) -> crate::Result<bool> {
        Ok(false)
    }

    // Foto-Sicherung gibt es nur auf Android (MediaStore-ContentObserver). Auf
    // Desktop ruft das Frontend diese Befehle nie auf (es prüft vorher
    // hasTauriAndroidShell()). Die Stubs müssen nur sauber kompilieren.
    pub fn is_photo_backup_running(&self) -> crate::Result<bool> {
        Ok(false)
    }

    pub fn has_media_permissions(&self) -> crate::Result<bool> {
        Ok(false)
    }

    pub fn request_media_permissions(&self) -> crate::Result<()> {
        Ok(())
    }

    /// Desktop/PC kennt keinen nativen Standort — dort holt ihn der Browser-Weg
    /// (`navigator.geolocation`) selbst, und der funktioniert dort auch.
    pub fn get_location(&self) -> crate::Result<crate::models::LocationFix> {
        Err(Error::Other("location_unavailable".into()))
    }

    /// No place lookup on the PC — the weather keeps „Mein Standort" (3526).
    pub fn reverse_geocode(&self, _latitude: f64, _longitude: f64, _language: Option<String>) -> crate::Result<crate::models::PlaceName> {
        Ok(crate::models::PlaceName::default())
    }

    pub fn enable_photo_backup(&self, _include_existing: bool) -> crate::Result<()> {
        Ok(())
    }

    pub fn disable_photo_backup(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn read_media_item_bytes(&self, _uri: String) -> crate::Result<MediaBytesResult> {
        Err(Error::Other("photo_backup_unavailable".into()))
    }

    pub fn read_media_item_range(&self, _uri: String, _offset: u64, _length: u64) -> crate::Result<MediaRangeResult> {
        Err(Error::Other("photo_backup_unavailable".into()))
    }

    // 4317: the phone gallery and the share inbox are Android only. The PC
    // answers „nothing here" — the page shows neither on the PC.
    pub fn list_device_media(&self, _before: Option<String>, _limit: Option<u32>) -> crate::Result<serde_json::Value> {
        Ok(serde_json::json!({ "items": [], "next": "", "mode": "none" }))
    }

    pub fn device_media_thumbnail(&self, _uri: String, _size: Option<u32>) -> crate::Result<MediaBytesResult> {
        Err(Error::Other("device_gallery_unavailable".into()))
    }

    pub fn media_access_mode(&self) -> crate::Result<String> {
        Ok("none".into())
    }

    pub fn open_app_settings(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn list_shared_files(&self) -> crate::Result<serde_json::Value> {
        Ok(serde_json::json!({ "items": [] }))
    }

    pub fn read_shared_file_range(&self, _id: String, _offset: u64, _length: u64) -> crate::Result<MediaRangeResult> {
        Err(Error::Other("shared_inbox_unavailable".into()))
    }

    pub fn remove_shared_file(&self, _id: String) -> crate::Result<()> {
        Ok(())
    }

    // Wetter-Widget gibt es nur auf Android (Homescreen-AppWidget). Auf Desktop
    // No-Op — das Frontend ruft diese Befehle nie auf (es prüft vorher
    // hasTauriAndroidShell()). Die Stubs müssen nur sauber kompilieren.
    pub fn set_weather_widget_location(&self, _location_json: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn refresh_weather_widget(&self) -> crate::Result<()> {
        Ok(())
    }

    // Alltag-Widgets gibt es nur auf Android (Homescreen-AppWidgets). Auf Desktop
    // No-Op — das Frontend prüft vorher hasTauriAndroidShell().
    pub fn set_day_widget_data(&self, _data_json: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn refresh_day_widget(&self) -> crate::Result<()> {
        Ok(())
    }

    // Anruf gibt es nur auf Android (Klingelton/Sperrbildschirm/FCM). Auf Desktop
    // No-Op — das Frontend ruft diese Befehle nie auf (es prüft vorher
    // hasTauriAndroidShell()). Die Stubs müssen nur sauber kompilieren.
    pub fn start_ringtone(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn stop_ringtone(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_incoming_caller_name(&self, _name: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn notify_call_screen_visible(&self, _video: bool) -> crate::Result<()> {
        Ok(())
    }

    pub fn notify_call_ended(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn cancel_incoming_call_notification(&self, _room: Option<String>) -> crate::Result<()> {
        Ok(())
    }

    pub fn notify_missed_call_caller(&self, _name: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn enrich_wakeup(
        &self,
        _kind: String,
        _title: Option<String>,
        _body: Option<String>,
        _target: Option<String>,
    ) -> crate::Result<()> {
        Ok(())
    }

    pub fn withdraw_wakeup(&self, _kind: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn clear_read_wakeup(&self, _target: Option<String>) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_muted_chats(&self, _muted_json: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn call_ring_probe(&self, _step: String) -> crate::Result<String> {
        Ok("{\"error\":\"no Android shell\"}".into())
    }

    pub fn set_call_diag(&self, _on: bool) -> crate::Result<()> {
        Ok(())
    }

    pub fn log_line(&self, _line: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn wake_window_probe(&self, _hidden_ms: u32) -> crate::Result<()> {
        Ok(())
    }

    pub fn drain_pending_call_events(&self) -> crate::Result<()> {
        Ok(())
    }

    pub fn ack_notification_target(&self, _tid: f64) -> crate::Result<()> {
        Ok(())
    }

    pub fn leave_app(&self) -> crate::Result<()> {
        Ok(())
    }

    /// The PC app restarts through the process plugin (version-sync.ts), not here.
    pub fn restart_app(&self) -> crate::Result<()> {
        Ok(())
    }

    /// Auf dem Desktop gibt es keine nativen Plugin-Ereignisse — die Anmeldung
    /// laeuft ins Leere statt zu scheitern.
    pub fn register_listener(&self, _event: String, _handler: tauri::ipc::Channel) -> crate::Result<()> {
        Ok(())
    }

    pub fn remove_listener(&self, _event: String, _channel_id: u32) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_call_audio_mode(
        &self,
        _active: bool,
        _speaker: bool,
        _route: Option<String>,
    ) -> crate::Result<serde_json::Value> {
        Ok(serde_json::Value::Null)
    }

    // 2949bi: Windows seals with DPAPI (bound to the Windows user profile);
    // Linux answers `mirror_seal_unavailable` and the app keeps no mirror
    // there (3406, `mirror_seal.rs`).
    pub fn mirror_seal(&self, data_b64: String) -> crate::Result<MirrorBlob> {
        crate::mirror_seal::seal(&data_b64)
            .map(|data_b64| MirrorBlob { data_b64 })
            .map_err(Error::Other)
    }

    pub fn mirror_open(&self, data_b64: String) -> crate::Result<MirrorBlob> {
        crate::mirror_seal::open(&data_b64)
            .map(|data_b64| MirrorBlob { data_b64 })
            .map_err(Error::Other)
    }

    // 597j: autofill is Android's; the desktop has nothing to store or open.
    pub fn set_autofill_items(&self, _items_json: String) -> crate::Result<AutofillStoreResult> {
        Ok(AutofillStoreResult { stored: false, error: String::new() })
    }

    pub fn autofill_status(&self) -> crate::Result<AutofillStatus> {
        Ok(AutofillStatus::default())
    }

    pub fn open_autofill_settings(&self) -> crate::Result<bool> {
        Ok(false)
    }

    // 597cw: the passkey provider is Android's; on the PC the extension signs (597cv).
    pub fn set_passkeys(&self, _items_json: String, _wipe: bool) -> crate::Result<AutofillStoreResult> {
        Ok(AutofillStoreResult { stored: false, error: String::new() })
    }

    pub fn take_new_passkeys(&self) -> crate::Result<NewPasskeys> {
        Ok(NewPasskeys::default())
    }

    pub fn passkey_status(&self) -> crate::Result<AutofillStatus> {
        Ok(AutofillStatus::default())
    }

    pub fn open_passkey_settings(&self) -> crate::Result<bool> {
        Ok(false)
    }

    /// 597ay: a PC screen is not raised from here — the show view then says nothing about it.
    pub fn set_full_brightness(&self, _on: bool) -> crate::Result<bool> {
        Ok(false)
    }

    // 4239: folder sync on the PC goes through the shell's own host commands
    // (desktop/src-tauri/src/folder_sync.rs); these are the phone's.
    pub fn folder_roots(&self) -> crate::Result<Vec<String>> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_pick(&self) -> crate::Result<Option<FolderPicked>> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_forget(&self, _root: String) -> crate::Result<()> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_list(&self, _root: String) -> crate::Result<Vec<FolderFile>> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_stamp(&self, _root: String) -> crate::Result<String> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_read_chunk(&self, _root: String, _path: String, _offset: u64, _len: u64) -> crate::Result<String> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_write_chunk(&self, _root: String, _path: String, _data_b64: String, _append: bool) -> crate::Result<()> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_write_done(&self, _root: String, _path: String) -> crate::Result<()> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_remove(&self, _root: String, _path: String) -> crate::Result<()> {
        Err(Error::Other("android_only".into()))
    }

    pub fn folder_free_space(&self, _root: String) -> crate::Result<Option<u64>> {
        Err(Error::Other("android_only".into()))
    }

    // 7169: the PC shells save through the web view's own downloads; these are the phone's.
    pub fn save_begin(&self, _name: String, _mime: String) -> crate::Result<String> {
        Err(Error::Other("android_only".into()))
    }

    pub fn save_chunk(&self, _id: String, _data_b64: String) -> crate::Result<()> {
        Err(Error::Other("android_only".into()))
    }

    pub fn save_done(&self, _id: String) -> crate::Result<String> {
        Err(Error::Other("android_only".into()))
    }

    pub fn save_drop(&self, _id: String) -> crate::Result<()> {
        Err(Error::Other("android_only".into()))
    }

    pub fn save_folder_open(&self) -> crate::Result<()> {
        Err(Error::Other("android_only".into()))
    }
}
