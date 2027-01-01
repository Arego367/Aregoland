// Mobil-Implementierung (Android jetzt; iOS-Anbindung folgt mit 497d). Die
// Rust-Befehle delegieren über die Tauri-Mobil-IPC an das Kotlin-Plugin
// (android/.../AregolandNativePlugin.kt). Die Befehlsnamen hier (camelCase)
// MÜSSEN mit den @Command-Methoden auf der Kotlin-Seite übereinstimmen.

use serde::{de::DeserializeOwned, Serialize};
use tauri::ipc::Channel;
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::models::{
    FolderFile, FolderListResult, FolderPickResult, FolderPicked, FolderRootsResult, FolderSpaceResult, FolderTextResult,
    AutofillStatus, AutofillStoreResult, NewPasskeys, BatteryState, BoolResult, StringResult, CallReadiness, NotifPermissionState, FcmTokenResult, HardwareKeyResult, PushWakeKeyResult,
    LocationFix, MediaBytesResult, PlaceName, MediaRangeResult, MirrorBlob, SetRemindersResult, ShellInfo, SignatureResult,
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "eu.aregoland.plugin.nativebridge";

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_aregolandnative);

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<AregolandNative<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "AregolandNativePlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_aregolandnative)?;
    Ok(AregolandNative(handle))
}

/// Zugriff auf das native Mobil-Plugin über den Tauri-PluginHandle.
pub struct AregolandNative<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetQuietHoursPayload {
    windows_json: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetNotifPrefsPayload {
    prefs_json: String,
}

// 597j: the vault's entries for the autofill service.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AutofillItemsPayload {
    items_json: String,
}

// 597cw: the vault's passkeys for the passkey provider.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PasskeysPayload {
    items_json: String,
    wipe: bool,
}

// 597ay: the show view's light.
#[derive(Serialize)]
struct BrightnessPayload {
    on: bool,
}

// 2958: Notification texts of the page's language — interface texts only.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetNotifTextsPayload {
    texts_json: String,
}

// 550q: Erlaubte Anruf-Pair-Rooms (Kontakte-only-Gate auf dem Gerät, Variante B).
// Inhaltsfrei — nur opake Raum-IDs (die ohnehin durchs Signaling laufen), KEINE
// Kontaktliste/Namen. Der FCM-Dienst prüft sie, bevor er am gesperrten Gerät
// klingelt; ein Nicht-Kontakt wird still abgewiesen.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetCallContactsPayload {
    contacts_json: String,
}

// Erinnerungs-Plan (Kennung, Titel, Zeitpunkt). Bleibt auf dem Gerät — die
// Hülle stellt daraus ihre eigenen Wecker (Aufgabe 907), sodass die Erinnerung
// ohne Netz und ohne Server kommt, und nennt dabei den fälligen Termin.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetRemindersPayload {
    reminders_json: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AliasPayload {
    alias: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerateHardwareKeyPayload {
    alias: String,
    attestation_challenge_b64: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SignHardwareKeyPayload {
    alias: String,
    data_b64: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnablePhotoBackupPayload {
    include_existing: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReverseGeocodePayload {
    latitude: f64,
    longitude: f64,
    language: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadMediaPayload {
    uri: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ListDeviceMediaPayload {
    before: Option<String>,
    limit: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceMediaThumbnailPayload {
    uri: String,
    size: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadSharedFileRangePayload {
    id: String,
    offset: u64,
    length: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SharedFilePayload {
    id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadMediaRangePayload {
    uri: String,
    offset: u64,
    length: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetWeatherWidgetLocationPayload {
    location_json: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetDayWidgetDataPayload {
    data_json: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CallerNamePayload {
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnrichWakeupPayload {
    kind: String,
    title: Option<String>,
    body: Option<String>,
    // Genaues Sprung-Ziel (JSON) — die WebView kennt beim Anreichern den Chat,
    // also kann der Tap dorthin führen statt nur auf die Liste.
    target: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WithdrawWakeupPayload {
    kind: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LogLinePayload {
    line: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WakeWindowProbePayload {
    hidden_ms: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClearReadWakeupPayload {
    target: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetMutedChatsPayload {
    muted_json: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CallRingProbePayload {
    step: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetCallDiagPayload {
    on: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CallAudioModePayload {
    active: bool,
    speaker: bool,
    route: Option<String>,
}

// 2037a: running number of the acknowledged notification tap. f64, because the
// JS side sends a plain number — the shell seeds the counter from the clock, and
// that fits into an f64 without rounding (milliseconds since 1970 are far below
// 2^53).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AckNotificationTargetPayload {
    tid: f64,
}

// 538q: Optionaler Anruf-Raum, den ein sichtbarer Client beansprucht.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CallRoomPayload {
    room: Option<String>,
}

// 669: Anruf-Typ für den Vordergrunddienst — Video braucht den Kamera-FGS-Typ,
// sonst entzieht Android beim Minimieren die Kamera.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CallScreenVisiblePayload {
    video: bool,
}

impl<R: Runtime> AregolandNative<R> {
    pub fn shell_info(&self) -> crate::Result<Option<ShellInfo>> {
        let info: ShellInfo = self.0.run_mobile_plugin("shellInfo", ())?;
        Ok(Some(info))
    }

    pub fn open_play_store(&self) -> crate::Result<()> {
        // Ergebnis (leeres Objekt) verwerfen — das Frontend ignoriert es ohnehin.
        self.0
            .run_mobile_plugin::<serde_json::Value>("openPlayStore", ())?;
        Ok(())
    }

    pub fn get_fcm_token(&self) -> crate::Result<String> {
        let r: FcmTokenResult = self.0.run_mobile_plugin("getFcmToken", ())?;
        Ok(r.token)
    }

    pub fn get_push_wake_key(&self) -> crate::Result<String> {
        let r: PushWakeKeyResult = self.0.run_mobile_plugin("getPushWakeKey", ())?;
        Ok(r.key)
    }

    /// 3653d: what the switch „Testumgebung" left in this install (its test
    /// world's wake key, Keystore keys and dev's page storage) goes — called
    /// once per start by the store app, never by the test app.
    pub fn forget_test_world(&self) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("forgetTestWorld", ())?;
        Ok(())
    }

    pub fn set_quiet_hours(&self, windows_json: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setQuietHours",
            SetQuietHoursPayload { windows_json },
        )?;
        Ok(())
    }

    pub fn set_notif_prefs(&self, prefs_json: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setNotifPrefs",
            SetNotifPrefsPayload { prefs_json },
        )?;
        Ok(())
    }

    pub fn set_notif_texts(&self, texts_json: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setNotifTexts",
            SetNotifTextsPayload { texts_json },
        )?;
        Ok(())
    }

    pub fn set_call_contacts(&self, contacts_json: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setCallContacts",
            SetCallContactsPayload { contacts_json },
        )?;
        Ok(())
    }

    pub fn set_reminders(&self, reminders_json: String) -> crate::Result<SetRemindersResult> {
        let r: SetRemindersResult = self
            .0
            .run_mobile_plugin("setReminders", SetRemindersPayload { reminders_json })?;
        Ok(r)
    }

    pub fn call_readiness(&self) -> crate::Result<CallReadiness> {
        let r: CallReadiness = self.0.run_mobile_plugin("callReadiness", ())?;
        Ok(r)
    }

    pub fn open_full_screen_intent_settings(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("openFullScreenIntentSettings", ())?;
        Ok(())
    }

    pub fn battery_unrestricted(&self) -> crate::Result<BatteryState> {
        let r: BatteryState = self.0.run_mobile_plugin("batteryUnrestricted", ())?;
        Ok(r)
    }

    pub fn request_battery_unrestricted(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("requestBatteryUnrestricted", ())?;
        Ok(())
    }

    pub fn request_notification_permission(&self) -> crate::Result<bool> {
        let r: BoolResult = self.0.run_mobile_plugin("requestNotificationPermission", ())?;
        Ok(r.value)
    }

    pub fn notification_permission_state(&self) -> crate::Result<NotifPermissionState> {
        let r: NotifPermissionState = self.0.run_mobile_plugin("notificationPermissionState", ())?;
        Ok(r)
    }

    pub fn open_notification_settings(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("openNotificationSettings", ())?;
        Ok(())
    }

    pub fn has_hardware_key(&self, alias: String) -> crate::Result<bool> {
        let r: BoolResult = self
            .0
            .run_mobile_plugin("hasHardwareKey", AliasPayload { alias })?;
        Ok(r.value)
    }

    pub fn generate_hardware_key(
        &self,
        alias: String,
        attestation_challenge_b64: String,
    ) -> crate::Result<HardwareKeyResult> {
        let r: HardwareKeyResult = self.0.run_mobile_plugin(
            "generateHardwareKey",
            GenerateHardwareKeyPayload {
                alias,
                attestation_challenge_b64,
            },
        )?;
        Ok(r)
    }

    pub fn sign_with_hardware_key(
        &self,
        alias: String,
        data_b64: String,
    ) -> crate::Result<SignatureResult> {
        let r: SignatureResult = self
            .0
            .run_mobile_plugin("signWithHardwareKey", SignHardwareKeyPayload { alias, data_b64 })?;
        Ok(r)
    }

    pub fn delete_hardware_key(&self, alias: String) -> crate::Result<bool> {
        let r: BoolResult = self
            .0
            .run_mobile_plugin("deleteHardwareKey", AliasPayload { alias })?;
        Ok(r.value)
    }

    // ── Foto-Sicherung (Aufgabe 497ap) ───────────────────────────────────────

    pub fn is_photo_backup_running(&self) -> crate::Result<bool> {
        let r: BoolResult = self.0.run_mobile_plugin("isPhotoBackupRunning", ())?;
        Ok(r.value)
    }

    pub fn has_media_permissions(&self) -> crate::Result<bool> {
        let r: BoolResult = self.0.run_mobile_plugin("hasMediaPermissions", ())?;
        Ok(r.value)
    }

    /// Ungefährer Standort über Androids LocationManager (Deckblatt 1185).
    /// Die Kotlin-Seite fragt die Berechtigung bei Bedarf selbst an und
    /// antwortet danach; ein Fehlschlag kommt als Grund-Text zurück
    /// ("permission-denied" / "location-disabled" / "no-provider" / "no-fix" /
    /// "timeout"), damit die App sagen kann WARUM (P14).
    pub fn get_location(&self) -> crate::Result<LocationFix> {
        Ok(self.0.run_mobile_plugin("getLocation", ())?)
    }

    /// The town of a coordinate through Android's own Geocoder (3526).
    pub fn reverse_geocode(&self, latitude: f64, longitude: f64, language: Option<String>) -> crate::Result<PlaceName> {
        Ok(self.0.run_mobile_plugin(
            "reverseGeocode",
            ReverseGeocodePayload { latitude, longitude, language },
        )?)
    }

    pub fn request_media_permissions(&self) -> crate::Result<()> {
        // Ergebnis verwerfen — das Resultat kommt als `photoBackupPermissionResult`-
        // Plugin-Event ins JS (fire-and-forget, wie die alte Kotlin-Hülle).
        self.0
            .run_mobile_plugin::<serde_json::Value>("requestMediaPermissions", ())?;
        Ok(())
    }

    pub fn enable_photo_backup(&self, include_existing: bool) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "enablePhotoBackup",
            EnablePhotoBackupPayload { include_existing },
        )?;
        Ok(())
    }

    pub fn disable_photo_backup(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("disablePhotoBackup", ())?;
        Ok(())
    }

    pub fn read_media_item_bytes(&self, uri: String) -> crate::Result<MediaBytesResult> {
        let r: MediaBytesResult = self
            .0
            .run_mobile_plugin("readMediaItemBytes", ReadMediaPayload { uri })?;
        Ok(r)
    }

    pub fn read_media_item_range(&self, uri: String, offset: u64, length: u64) -> crate::Result<MediaRangeResult> {
        let r: MediaRangeResult = self
            .0
            .run_mobile_plugin("readMediaItemRange", ReadMediaRangePayload { uri, offset, length })?;
        Ok(r)
    }

    // ── Handy-Galerie und Teilen (4317) ───────────────────────────────────────

    pub fn list_device_media(&self, before: Option<String>, limit: Option<u32>) -> crate::Result<serde_json::Value> {
        Ok(self.0.run_mobile_plugin("listDeviceMedia", ListDeviceMediaPayload { before, limit })?)
    }

    pub fn device_media_thumbnail(&self, uri: String, size: Option<u32>) -> crate::Result<MediaBytesResult> {
        Ok(self.0.run_mobile_plugin("deviceMediaThumbnail", DeviceMediaThumbnailPayload { uri, size })?)
    }

    pub fn media_access_mode(&self) -> crate::Result<String> {
        let r: StringResult = self.0.run_mobile_plugin("mediaAccessMode", ())?;
        Ok(r.value)
    }

    pub fn open_app_settings(&self) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("openAppSettings", ())?;
        Ok(())
    }

    pub fn list_shared_files(&self) -> crate::Result<serde_json::Value> {
        Ok(self.0.run_mobile_plugin("listSharedFiles", ())?)
    }

    pub fn read_shared_file_range(&self, id: String, offset: u64, length: u64) -> crate::Result<MediaRangeResult> {
        Ok(self.0.run_mobile_plugin("readSharedFileRange", ReadSharedFileRangePayload { id, offset, length })?)
    }

    pub fn remove_shared_file(&self, id: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("removeSharedFile", SharedFilePayload { id })?;
        Ok(())
    }

    // ── Wetter-Widget (Aufgabe 497aq) ─────────────────────────────────────────

    pub fn set_weather_widget_location(&self, location_json: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setWeatherWidgetLocation",
            SetWeatherWidgetLocationPayload { location_json },
        )?;
        Ok(())
    }

    pub fn refresh_weather_widget(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("refreshWeatherWidget", ())?;
        Ok(())
    }

    // ── Alltag-Widgets (Aufgabe 697) ──────────────────────────────────────────

    pub fn set_day_widget_data(&self, data_json: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setDayWidgetData",
            SetDayWidgetDataPayload { data_json },
        )?;
        Ok(())
    }

    pub fn refresh_day_widget(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("refreshDayWidget", ())?;
        Ok(())
    }

    // ── Anruf (Aufgabe 497s) ──────────────────────────────────────────────────

    pub fn start_ringtone(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("startRingtone", ())?;
        Ok(())
    }

    pub fn stop_ringtone(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("stopRingtone", ())?;
        Ok(())
    }

    pub fn set_incoming_caller_name(&self, name: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setIncomingCallerName",
            CallerNamePayload { name },
        )?;
        Ok(())
    }

    pub fn notify_call_screen_visible(&self, video: bool) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "notifyCallScreenVisible",
            CallScreenVisiblePayload { video },
        )?;
        Ok(())
    }

    pub fn notify_call_ended(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("notifyCallEnded", ())?;
        Ok(())
    }

    pub fn cancel_incoming_call_notification(&self, room: Option<String>) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "cancelIncomingCallNotification",
            CallRoomPayload { room },
        )?;
        Ok(())
    }

    pub fn notify_missed_call_caller(&self, name: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "notifyMissedCallCaller",
            CallerNamePayload { name },
        )?;
        Ok(())
    }

    pub fn enrich_wakeup(
        &self,
        kind: String,
        title: Option<String>,
        body: Option<String>,
        target: Option<String>,
    ) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "enrichWakeup",
            EnrichWakeupPayload { kind, title, body, target },
        )?;
        Ok(())
    }

    pub fn withdraw_wakeup(&self, kind: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "withdrawWakeup",
            WithdrawWakeupPayload { kind },
        )?;
        Ok(())
    }

    pub fn log_line(&self, line: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("logLine", LogLinePayload { line })?;
        Ok(())
    }

    pub fn wake_window_probe(&self, hidden_ms: u32) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "wakeWindowProbe",
            WakeWindowProbePayload { hidden_ms },
        )?;
        Ok(())
    }

    pub fn clear_read_wakeup(&self, target: Option<String>) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "clearReadWakeup",
            ClearReadWakeupPayload { target },
        )?;
        Ok(())
    }

    pub fn set_muted_chats(&self, muted_json: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "setMutedChats",
            SetMutedChatsPayload { muted_json },
        )?;
        Ok(())
    }

    pub fn call_ring_probe(&self, step: String) -> crate::Result<String> {
        let r: StringResult = self.0.run_mobile_plugin("callRingProbe", CallRingProbePayload { step })?;
        Ok(r.value)
    }

    pub fn set_call_diag(&self, on: bool) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("setCallDiag", SetCallDiagPayload { on })?;
        Ok(())
    }

    pub fn drain_pending_call_events(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("drainPendingCallEvents", ())?;
        Ok(())
    }

    pub fn ack_notification_target(&self, tid: f64) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("ackNotificationTarget", AckNotificationTargetPayload { tid })?;
        Ok(())
    }

    pub fn leave_app(&self) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("leaveApp", ())?;
        Ok(())
    }

    pub fn restart_app(&self) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("restartApp", ())?;
        Ok(())
    }

    pub fn set_call_audio_mode(
        &self,
        active: bool,
        speaker: bool,
        route: Option<String>,
    ) -> crate::Result<serde_json::Value> {
        Ok(self.0.run_mobile_plugin::<serde_json::Value>(
            "setCallAudioMode",
            CallAudioModePayload { active, speaker, route },
        )?)
    }

    // ── 2949be: sealed native mirror ─────────────────────────────────────────

    pub fn mirror_seal(&self, data_b64: String) -> crate::Result<MirrorBlob> {
        let r: MirrorBlob = self.0.run_mobile_plugin("mirrorSeal", MirrorBlob { data_b64 })?;
        Ok(r)
    }

    pub fn mirror_open(&self, data_b64: String) -> crate::Result<MirrorBlob> {
        let r: MirrorBlob = self.0.run_mobile_plugin("mirrorOpen", MirrorBlob { data_b64 })?;
        Ok(r)
    }

    // ── 597j: autofill ──────────────────────────────────────────────────────

    pub fn set_autofill_items(&self, items_json: String) -> crate::Result<AutofillStoreResult> {
        let r: AutofillStoreResult = self
            .0
            .run_mobile_plugin("setAutofillItems", AutofillItemsPayload { items_json })?;
        Ok(r)
    }

    pub fn autofill_status(&self) -> crate::Result<AutofillStatus> {
        let r: AutofillStatus = self.0.run_mobile_plugin("autofillStatus", ())?;
        Ok(r)
    }

    pub fn open_autofill_settings(&self) -> crate::Result<bool> {
        let r: BoolResult = self.0.run_mobile_plugin("openAutofillSettings", ())?;
        Ok(r.value)
    }

    // ── 597cw: passkey provider ─────────────────────────────────────────────

    pub fn set_passkeys(&self, items_json: String, wipe: bool) -> crate::Result<AutofillStoreResult> {
        let r: AutofillStoreResult = self.0.run_mobile_plugin("setPasskeys", PasskeysPayload { items_json, wipe })?;
        Ok(r)
    }

    pub fn take_new_passkeys(&self) -> crate::Result<NewPasskeys> {
        let r: NewPasskeys = self.0.run_mobile_plugin("takeNewPasskeys", ())?;
        Ok(r)
    }

    pub fn passkey_status(&self) -> crate::Result<AutofillStatus> {
        let r: AutofillStatus = self.0.run_mobile_plugin("passkeyStatus", ())?;
        Ok(r)
    }

    pub fn open_passkey_settings(&self) -> crate::Result<bool> {
        let r: BoolResult = self.0.run_mobile_plugin("openPasskeySettings", ())?;
        Ok(r.value)
    }

    pub fn set_full_brightness(&self, on: bool) -> crate::Result<bool> {
        let r: BoolResult = self.0.run_mobile_plugin("setFullBrightness", BrightnessPayload { on })?;
        Ok(r.value)
    }

    /// Melder anmelden. Die Nutzlast geht 1:1 an die `registerListener`-Methode
    /// der Tauri-Basisklasse `Plugin` (Kotlin). Der Kanal serialisiert sich als
    /// `__CHANNEL__:<id>` — genau das Format, das der Kotlin-`ChannelDeserializer`
    /// erwartet; deshalb reicht das blosse Durchreichen.
    pub fn register_listener(&self, event: String, handler: Channel) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "registerListener",
            RegisterListenerPayload { event, handler },
        )?;
        Ok(())
    }

    /// Melder abmelden (Gegenstueck zu [`Self::register_listener`]).
    pub fn remove_listener(&self, event: String, channel_id: u32) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "removeListener",
            RemoveListenerPayload { event, channel_id },
        )?;
        Ok(())
    }

    // ── Ordner-Abgleich (4239) ───────────────────────────────────────────────

    pub fn folder_roots(&self) -> crate::Result<Vec<String>> {
        let r: FolderRootsResult = self.0.run_mobile_plugin("folderRoots", ())?;
        Ok(r.roots)
    }

    pub fn folder_pick(&self) -> crate::Result<Option<FolderPicked>> {
        let r: FolderPickResult = self.0.run_mobile_plugin("folderPick", ())?;
        Ok(r.picked)
    }

    pub fn folder_forget(&self, root: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("folderForget", FolderPayload { root, ..Default::default() })?;
        Ok(())
    }

    pub fn folder_list(&self, root: String) -> crate::Result<Vec<FolderFile>> {
        let r: FolderListResult = self.0.run_mobile_plugin("folderList", FolderPayload { root, ..Default::default() })?;
        Ok(r.files)
    }

    pub fn folder_stamp(&self, root: String) -> crate::Result<String> {
        let r: FolderTextResult = self.0.run_mobile_plugin("folderStamp", FolderPayload { root, ..Default::default() })?;
        Ok(r.value)
    }

    pub fn folder_read_chunk(&self, root: String, path: String, offset: u64, len: u64) -> crate::Result<String> {
        let r: FolderTextResult = self.0.run_mobile_plugin(
            "folderReadChunk",
            FolderPayload { root, path: Some(path), offset: Some(offset), len: Some(len), ..Default::default() },
        )?;
        Ok(r.value)
    }

    pub fn folder_write_chunk(&self, root: String, path: String, data_b64: String, append: bool) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>(
            "folderWriteChunk",
            FolderPayload { root, path: Some(path), data_b64: Some(data_b64), append: Some(append), ..Default::default() },
        )?;
        Ok(())
    }

    pub fn folder_write_done(&self, root: String, path: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("folderWriteDone", FolderPayload { root, path: Some(path), ..Default::default() })?;
        Ok(())
    }

    pub fn folder_remove(&self, root: String, path: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("folderRemove", FolderPayload { root, path: Some(path), ..Default::default() })?;
        Ok(())
    }

    pub fn folder_free_space(&self, root: String) -> crate::Result<Option<u64>> {
        let r: FolderSpaceResult = self.0.run_mobile_plugin("folderFreeSpace", FolderPayload { root, ..Default::default() })?;
        Ok(r.value)
    }

    // ── 7169: files the page saves ───────────────────────────────────────────

    pub fn save_begin(&self, name: String, mime: String) -> crate::Result<String> {
        let r: FolderTextResult = self.0.run_mobile_plugin("saveBegin", SavePayload { name: Some(name), mime: Some(mime), ..Default::default() })?;
        Ok(r.value)
    }

    pub fn save_chunk(&self, id: String, data_b64: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("saveChunk", SavePayload { id: Some(id), data_b64: Some(data_b64), ..Default::default() })?;
        Ok(())
    }

    pub fn save_done(&self, id: String) -> crate::Result<String> {
        let r: FolderTextResult = self.0.run_mobile_plugin("saveDone", SavePayload { id: Some(id), ..Default::default() })?;
        Ok(r.value)
    }

    pub fn save_drop(&self, id: String) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("saveDrop", SavePayload { id: Some(id), ..Default::default() })?;
        Ok(())
    }

    pub fn save_folder_open(&self) -> crate::Result<()> {
        self.0.run_mobile_plugin::<serde_json::Value>("saveFolderOpen", ())?;
        Ok(())
    }
}

/// The arguments of every save call (SaveArgs in Kotlin); unset ones stay out.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct SavePayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data_b64: Option<String>,
}

/// The arguments of every folder call (FolderArgs in Kotlin); unset ones stay out.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct FolderPayload {
    root: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    offset: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    len: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    data_b64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    append: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RegisterListenerPayload {
    event: String,
    handler: Channel,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoveListenerPayload {
    event: String,
    channel_id: u32,
}
