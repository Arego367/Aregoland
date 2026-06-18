// Mobil-Implementierung (Android jetzt; iOS-Anbindung folgt mit 497d). Die
// Rust-Befehle delegieren über die Tauri-Mobil-IPC an das Kotlin-Plugin
// (android/.../AregolandNativePlugin.kt). Die Befehlsnamen hier (camelCase)
// MÜSSEN mit den @Command-Methoden auf der Kotlin-Seite übereinstimmen.

use serde::{de::DeserializeOwned, Serialize};
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::models::ShellInfo;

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
}
