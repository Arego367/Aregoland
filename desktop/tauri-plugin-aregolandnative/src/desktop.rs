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

use crate::models::ShellInfo;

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

    pub fn set_quiet_hours(&self, _windows_json: String) -> crate::Result<()> {
        Ok(())
    }

    pub fn set_notif_prefs(&self, _prefs_json: String) -> crate::Result<()> {
        Ok(())
    }
}
