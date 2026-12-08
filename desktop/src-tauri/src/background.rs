// Hintergrund-Betrieb der PC-App (Aufgabe 907f).
//
// Zwei Einstellungen — und beide gehören dem NUTZER (Aras' Entscheidung, 907e:
// „Hier soll ein Nutzer entscheiden ob die App darf in Hintergrund laufen oder
// nicht … uns is es egal, wir liefern nur ein Werkzeug"):
//
//   • startWithSystem — Aregoland startet mit dem PC.        Standard: an
//   • closeToTray     — X schiebt in den Hintergrund statt
//                       zu beenden (Symbol bei der Uhr).     Standard: an
//
// Warum das zu „Erinnerungen ohne Server" gehört: Die PC-App löst ihre
// Erinnerungen selbst aus, solange sie läuft — ohne Netz, ohne Server. Beendet
// der Nutzer sie wirklich, kommt keine Erinnerung. Das ist ausdrücklich gewollt
// und bekommt KEINE Ersatzlösung: „Wenn es wirklich zu ist, dann soll genau das
// gleiche sein, wie ein ausgeschaltetes Handy oder selbst PC."
//
// Alles hier ist Eigenbau ohne neue Fremd-Abhängigkeit:
//   • Symbol bei der Uhr → `tray-icon`-Funktion von Tauri selbst (freigegeben).
//   • Mit-dem-PC-starten → Windows: Eintrag unter dem Autostart-Schlüssel der
//     Registrierung über das mitgelieferte `reg.exe`. Linux: eine
//     `.desktop`-Datei in `~/.config/autostart`. Beides sind Bordmittel des
//     Betriebssystems, kein fremder Code.

use std::fs;
use std::path::PathBuf;
#[cfg(desktop)]
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

// ── Nur EINE Aregoland-App gleichzeitig ─────────────────────────────────────
//
// Erst durch den Hintergrund-Betrieb wird das zum Problem: Die App liegt
// versteckt bei der Uhr, der Nutzer klickt aufs Desktop-Symbol — und startet
// eine ZWEITE Aregoland-App mit DERSELBEN Geräte-Identität. Zwei Fenster, zwei
// Verbindungen zum Signaling-Server für ein Gerät, zwei Zugriffe auf denselben
// lokalen Speicher. Vorher konnte das nicht passieren: Schließen beendete die
// App.
//
// Eigenbau ohne neue Abhängigkeit: Die erste Instanz belegt einen festen Platz
// auf dem eigenen Rechner (127.0.0.1). Wer ihn nicht bekommt, fragt kurz nach —
// meldet sich Aregoland, holt die laufende App ihr Fenster nach vorn und die
// neue beendet sich sofort (noch bevor ein Fenster entsteht). Antwortet etwas
// anderes, gehört der Platz einem fremden Programm und wir starten normal.
//
// Nur die Rückschleife (127.0.0.1): So fragt Windows NICHT nach einer
// Firewall-Freigabe, und vom Netz aus ist nichts erreichbar.

/// Fester Platz auf der Rückschleife. Frei gewählt aus dem oberen, für nichts
/// Bestimmtes reservierten Bereich. 3653d: the test app (card 0.130) runs
/// beside the store app on a test PC — its own place, or each would take the
/// other for itself and stay closed.
#[cfg(all(desktop, not(test_app)))]
const SINGLE_PORT: u16 = 47907;
#[cfg(all(desktop, test_app))]
const SINGLE_PORT: u16 = 47908;

/// Was die neue Instanz ruft, und was die laufende zurückruft. Die Kennung des
/// Nutzers hängt mit dran: Auf einem Familien-PC mit zwei Windows-Konten läuft
/// je eine eigene App — die dürfen sich nicht gegenseitig abschalten.
#[cfg(desktop)]
const HELLO: &str = "aregoland-desktop-hallo";
#[cfg(desktop)]
const REPLY: &str = "aregoland-desktop-hier";

#[cfg(desktop)]
#[derive(Debug)]
pub enum SingleInstance {
    /// Wir sind die erste — der Horcher gehört uns.
    First(std::net::TcpListener),
    /// Es läuft schon eine App desselben Nutzers; sie holt ihr Fenster nach vorn.
    AlreadyRunning,
    /// Der Platz gehört jemand anderem (fremdes Programm, anderes Windows-Konto).
    /// Dann starten wir normal — lieber zwei Fenster als gar keine App.
    /// 6070: only after a holder stayed silent for ASK_FOR_MS, never on the
    /// first silent ask.
    Unclear,
}

#[cfg(desktop)]
fn user_tag() -> String {
    std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "-".to_string())
}

/// Antwort der laufenden App auf einen Anruf zusammenbauen — rein, damit die
/// Regel prüfbar ist. Returns the reply and whether the caller is the same
/// user (only then does the window come forward). 6070: every Aregoland caller
/// gets a reply naming the holder's user — the caller of another Windows
/// account reads it as foreign at once instead of waiting out a silence.
#[cfg(desktop)]
fn answer(request: &str, own_user: &str) -> Option<(String, bool)> {
    let mut parts = request.trim().splitn(2, '\t');
    let hello = parts.next()?;
    let user = parts.next().unwrap_or("");
    if hello != HELLO {
        return None;
    }
    Some((format!("{REPLY}\t{own_user}"), user == own_user))
}

/// 6070: how long a new start keeps asking a holder that does not answer yet.
/// A busy holder (just woken, still in its first seconds) is still ours — a
/// second window over the same profile stood 45 h at the page's one-window
/// notice (diagnose #372, Windows 0.0.62). Only after this does a silent
/// holder count as foreign.
#[cfg(desktop)]
const ASK_FOR_MS: u64 = 10_000;
/// 6070: pause between two asks.
#[cfg(desktop)]
const ASK_PAUSE_MS: u64 = 250;

/// 6070: what one ask of the holder said.
#[cfg(desktop)]
#[derive(Debug, PartialEq, Eq)]
enum Asked {
    /// Aregoland of the same user answered.
    Ours,
    /// Something answered, and it is not ours (foreign program, other account).
    Foreign,
    /// Nobody took the call or nothing came back in time — ask again.
    Silent,
}

/// 6070: a reply read — pure, so the rule is testable. An empty reply (the
/// holder closed without a word, or took the call before it could answer) is
/// silence, not a foreign program.
#[cfg(desktop)]
fn read_reply(got: &str, own_user: &str) -> Asked {
    let got = got.trim();
    if got.is_empty() {
        Asked::Silent
    } else if got == format!("{REPLY}\t{own_user}") {
        Asked::Ours
    } else {
        Asked::Foreign
    }
}

#[cfg(desktop)]
fn ask_holder(addr: std::net::SocketAddrV4) -> Asked {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    let Ok(mut stream) = TcpStream::connect_timeout(&addr.into(), Duration::from_millis(700)) else {
        return Asked::Silent;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(700)));
    if stream
        .write_all(format!("{HELLO}\t{}\n", user_tag()).as_bytes())
        .is_err()
    {
        return Asked::Silent;
    }
    let mut buf = [0u8; 128];
    let Ok(n) = stream.read(&mut buf) else {
        return Asked::Silent;
    };
    read_reply(&String::from_utf8_lossy(&buf[..n]), &user_tag())
}

/// Den Platz belegen — oder herausfinden, dass schon eine App läuft.
///
/// Muss VOR dem Bauen des Fensters laufen: Eine zweite Instanz soll gar kein
/// Fenster erst aufblitzen lassen.
///
/// 6070: a holder that stays silent is asked again until ASK_FOR_MS — before,
/// one silent ask of 700 ms opened a second window over the same profile. A
/// freed place (the holder just ended) is taken on the next round. Only a bind
/// that fails for another reason than „in use" (e.g. a port Windows reserved)
/// gives up at once: then nobody can hold the place and asking cannot help.
#[cfg(desktop)]
pub fn claim_single_instance() -> SingleInstance {
    use std::io::ErrorKind;
    use std::net::{Ipv4Addr, SocketAddrV4, TcpListener};
    use std::time::{Duration, Instant};

    let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, SINGLE_PORT);
    let deadline = Instant::now() + Duration::from_millis(ASK_FOR_MS);
    loop {
        match TcpListener::bind(addr) {
            Ok(listener) => return SingleInstance::First(listener),
            Err(err) if err.kind() != ErrorKind::AddrInUse => return SingleInstance::Unclear,
            Err(_) => {}
        }
        match ask_holder(addr) {
            Asked::Ours => return SingleInstance::AlreadyRunning,
            Asked::Foreign => return SingleInstance::Unclear,
            Asked::Silent if Instant::now() >= deadline => return SingleInstance::Unclear,
            Asked::Silent => std::thread::sleep(Duration::from_millis(ASK_PAUSE_MS)),
        }
    }
}

/// 6070: the app, once it is there; before that a call only notes that the
/// window is wanted, and `serve_single_instance` shows it.
#[cfg(desktop)]
static SINGLE_APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();
#[cfg(desktop)]
static SHOW_WANTED: AtomicBool = AtomicBool::new(false);

/// Auf Anrufe neuer Instanzen horchen. Läuft als eigener Faden bis zum Ende
/// der App.
///
/// 6070: started right after the place is taken, BEFORE the app is built —
/// it once started only at the end of the setup, and the setup runs
/// PowerShell for the Store's startup task (seconds at sign-in). A start in
/// that gap got no answer and opened a second window.
#[cfg(desktop)]
pub fn answer_single_instance(listener: std::net::TcpListener) {
    use std::io::{Read, Write};
    use std::time::Duration;

    std::thread::spawn(move || {
        let own = user_tag();
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
            let mut buf = [0u8; 128];
            let Ok(n) = stream.read(&mut buf) else { continue };
            let request = String::from_utf8_lossy(&buf[..n]).to_string();
            let Some((reply, same_user)) = answer(&request, &own) else { continue };
            let _ = stream.write_all(reply.as_bytes());
            drop(stream);
            if !same_user {
                continue;
            }
            // Der Nutzer hat auf das Programm-Symbol geklickt — er will die App
            // sehen, auch wenn sie nur versteckt lag.
            match SINGLE_APP.get() {
                Some(app) => show_window(app),
                None => SHOW_WANTED.store(true, Ordering::SeqCst),
            }
        }
    });
}

/// 6070: hand the built app to the answering thread, and show the window if
/// a start asked for it while the app was still being built.
#[cfg(desktop)]
pub fn serve_single_instance(app: AppHandle) {
    let _ = SINGLE_APP.set(app.clone());
    if SHOW_WANTED.swap(false, Ordering::SeqCst) {
        show_window(&app);
    }
}

/// Datei mit den beiden Einstellungen — neben `root.txt` im app-lokalen
/// Datenordner. Bewusst auf der Platte und nicht nur im Browser-Speicher: Das
/// X-Verhalten muss schon feststehen, bevor die Oberfläche geladen ist, und der
/// Autostart wird bei jedem Start gegen den gespeicherten Wunsch nachgezogen.
const BEHAVIOR_FILE: &str = "desktop-behavior.json";

/// Name des Autostart-Eintrags (Registrierung bzw. `.desktop`-Datei). Auf dem
/// Handy gibt es beides nicht — dort startet die App über das System.
#[cfg(all(any(windows, target_os = "linux"), not(test_app)))]
const AUTOSTART_NAME: &str = "AregolandDesktop";
/// 3653d: the test app's own entry, never the store app's.
#[cfg(all(any(windows, target_os = "linux"), test_app))]
const AUTOSTART_NAME: &str = "AregolandTest";

#[cfg(windows)]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Behavior {
    pub start_with_system: bool,
    pub close_to_tray: bool,
}

impl Default for Behavior {
    /// Beides an — Aras' Wunsch als Vorgabe („beim Start startet, X schiebt in
    /// den Hintergrund"). Wer es anders will, stellt es um.
    fn default() -> Self {
        Self {
            start_with_system: true,
            close_to_tray: true,
        }
    }
}

pub struct BehaviorState(pub Mutex<Behavior>);

/// Wird gesetzt, bevor die App über das Symbol-Menü beendet wird. Ohne das
/// könnte der „X schiebt in den Hintergrund"-Griff das Beenden selbst abfangen
/// — die App ließe sich dann nicht mehr schließen.
#[cfg(desktop)]
static QUITTING: AtomicBool = AtomicBool::new(false);

fn behavior_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join(BEHAVIOR_FILE))
}

/// Gespeicherte Einstellungen lesen. Fehlt die Datei oder ist sie kaputt, gilt
/// die Vorgabe — die App startet nie ohne gültigen Zustand.
pub fn load<R: Runtime>(app: &AppHandle<R>) -> Behavior {
    let Some(path) = behavior_path(app) else {
        return Behavior::default();
    };
    let Ok(text) = fs::read_to_string(path) else {
        return Behavior::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

pub fn save<R: Runtime>(app: &AppHandle<R>, value: Behavior) -> Result<(), String> {
    let path = behavior_path(app).ok_or_else(|| "app_local_data_dir".to_string())?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|err| format!("create_dir_all: {err}"))?;
    }
    let text = serde_json::to_string(&value).map_err(|err| format!("serialize: {err}"))?;
    fs::write(&path, text).map_err(|err| format!("write {BEHAVIOR_FILE}: {err}"))
}

/// Den Autostart-Wunsch beim Betriebssystem durchsetzen.
///
/// Wird bei jedem Start aufgerufen, nicht nur beim Umschalten: Ein Eintrag kann
/// von außen verschwinden (Aufräum-Werkzeug, neuer Installationspfad nach einem
/// Update). Dann stünde die Einstellung auf „an" und nichts passierte.
pub fn apply_autostart(enabled: bool) -> Result<(), String> {
    set_autostart(enabled)
}

/// 597dg: the Store package's startup task (`desktop/msix/AppxManifest.xml`,
/// TaskId below). A packaged app cannot write the Run key — Windows keeps its
/// registry writes private — so the task is switched through Windows'
/// StartupTask API. PowerShell reaches it without a new dependency; started
/// from the packaged app it runs with the package's identity.
#[cfg(windows)]
const STARTUP_TASK_ID: &str = "AregolandAutostart";

/// The PowerShell lines that switch the startup task and print its state.
#[cfg(any(windows, test))]
fn startup_task_script(task_id: &str, enabled: bool) -> String {
    let change = if enabled {
        "$state = Await ($task.RequestEnableAsync()) ([Windows.ApplicationModel.StartupTaskState])"
    } else {
        "$task.Disable(); $state = $task.State"
    };
    format!(
        "$ErrorActionPreference='Stop'; \
         Add-Type -AssemblyName System.Runtime.WindowsRuntime; \
         $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0]; \
         function Await($op, $type) {{ $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }}; \
         [Windows.ApplicationModel.StartupTask,Windows.ApplicationModel,ContentType=WindowsRuntime] | Out-Null; \
         $task = Await ([Windows.ApplicationModel.StartupTask]::GetAsync('{task_id}')) ([Windows.ApplicationModel.StartupTask]); \
         {change}; Write-Output $state"
    )
}

/// Whether the state PowerShell printed is the one asked for. „DisabledByUser"
/// on enable: the person switched Aregoland off in Windows' startup apps —
/// only they can switch it on there again.
#[cfg(any(windows, test))]
fn startup_task_state_ok(enabled: bool, state: &str) -> bool {
    let s = state.trim();
    if enabled {
        s == "Enabled" || s == "EnabledByPolicy"
    } else {
        s.starts_with("Disabled")
    }
}

#[cfg(windows)]
fn set_startup_task(enabled: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &startup_task_script(STARTUP_TASK_ID, enabled)])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("powershell starten: {err}"))?;
    let state = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if out.status.success() && startup_task_state_ok(enabled, &state) {
        return Ok(());
    }
    Err(format!(
        "startup task: {} {}",
        state,
        String::from_utf8_lossy(&out.stderr).trim()
    ))
}

#[cfg(windows)]
fn set_autostart(enabled: bool) -> Result<(), String> {
    if crate::ota_assets::STORE_BUILD {
        return set_startup_task(enabled);
    }
    use std::os::windows::process::CommandExt;
    // Ohne dieses Flag blitzt bei jedem Aufruf ein schwarzes Konsolenfenster auf.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let exe = std::env::current_exe().map_err(|err| format!("current_exe: {err}"))?;
    let value = format!("\"{}\"", exe.display());

    let mut cmd = std::process::Command::new("reg");
    if enabled {
        cmd.args([
            "add",
            RUN_KEY,
            "/v",
            AUTOSTART_NAME,
            "/t",
            "REG_SZ",
            "/d",
            &value,
            "/f",
        ]);
    } else {
        cmd.args(["delete", RUN_KEY, "/v", AUTOSTART_NAME, "/f"]);
    }
    let out = cmd
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("reg starten: {err}"))?;
    if out.status.success() {
        return Ok(());
    }
    // Beim Ausschalten ist „gibt es gar nicht" der Normalfall, kein Fehler.
    if !enabled {
        return Ok(());
    }
    Err(format!(
        "reg: {}",
        String::from_utf8_lossy(&out.stderr).trim()
    ))
}

#[cfg(target_os = "linux")]
fn set_autostart(enabled: bool) -> Result<(), String> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .ok_or_else(|| "kein HOME".to_string())?;
    let dir = base.join("autostart");
    let file = dir.join(format!("{AUTOSTART_NAME}.desktop"));

    if !enabled {
        // Nicht vorhanden = schon aus.
        match fs::remove_file(&file) {
            Ok(()) => return Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(err) => return Err(format!("autostart entfernen: {err}")),
        }
    }

    // 3424: an AppImage runs from a mount under /tmp that is gone after the
    // app ends — current_exe() is that mount, so the login start found
    // nothing. The AppImage runtime names the file itself in APPIMAGE.
    let exe = match appimage_file(std::env::var_os("APPIMAGE")) {
        Some(file) => file,
        None => std::env::current_exe().map_err(|err| format!("current_exe: {err}"))?,
    };
    fs::create_dir_all(&dir).map_err(|err| format!("autostart-Ordner: {err}"))?;
    let entry = format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Name=Aregoland\n\
         Exec=\"{}\"\n\
         Terminal=false\n\
         X-GNOME-Autostart-enabled=true\n",
        exe.display()
    );
    fs::write(&file, entry).map_err(|err| format!("autostart schreiben: {err}"))
}

/// The AppImage file this process was started from: APPIMAGE when it is an
/// absolute path to an existing file, else None (a .deb install, `cargo run`).
#[cfg(target_os = "linux")]
fn appimage_file(value: Option<std::ffi::OsString>) -> Option<PathBuf> {
    let file = PathBuf::from(value?);
    (file.is_absolute() && file.is_file()).then_some(file)
}

// macOS und Mobil: Für macOS bauen wir derzeit gar kein Paket (release.sh kennt
// nur windows/linux), und auf dem Handy gibt es weder Fenster noch Autostart.
// Kein stiller Fehlschlag — es gibt hier schlicht nichts zu tun.
#[cfg(not(any(windows, target_os = "linux")))]
fn set_autostart(_enabled: bool) -> Result<(), String> {
    Ok(())
}

/// Das Fenster nach vorn holen, wenn es im Hintergrund liegt.
///
/// Gibt `true` zurück, wenn es wirklich hervorgeholt wurde — dann war die App
/// versteckt. War sie ohnehin sichtbar, passiert NICHTS: Ein Fokus-Klau mitten
/// im Tippen wäre schlimmer als die Meldung selbst.
#[cfg(desktop)]
pub fn present_window<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    let versteckt = !window.is_visible().unwrap_or(true) || window.is_minimized().unwrap_or(false);
    if !versteckt {
        return false;
    }
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    true
}

#[cfg(not(desktop))]
pub fn present_window<R: Runtime>(_app: &AppHandle<R>) -> bool {
    false
}

/// Soll das Schließen-Kreuz abgefangen werden? Beim Beenden über das
/// Symbol-Menü nicht — sonst käme die App nie zur Ruhe.
#[cfg(desktop)]
pub fn should_hide_on_close<R: Runtime>(app: &AppHandle<R>) -> bool {
    if QUITTING.load(Ordering::SeqCst) {
        return false;
    }
    app.try_state::<BehaviorState>()
        .and_then(|state| state.0.lock().ok().map(|b| b.close_to_tray))
        .unwrap_or(true)
}

/// Symbol bei der Uhr aufsetzen: Linksklick holt das Fenster zurück, das Menü
/// bietet „Öffnen" und „Beenden".
///
/// Ohne diesen Weg zurück wäre die im Hintergrund liegende App unerreichbar —
/// sie ließe sich weder öffnen noch beenden.
#[cfg(desktop)]
pub fn init_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let open_item = MenuItem::with_id(app, "open", "Aregoland öffnen", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Beenden", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id("aregoland-tray")
        .tooltip("Aregoland")
        .menu(&menu)
        // Linksklick soll das Fenster holen, nicht das Menü aufklappen.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => {
                show_window(app);
            }
            "quit" => {
                // Erst merken, dann beenden: sonst fängt der Schließen-Griff das
                // Beenden ab und versteckt das Fenster wieder.
                QUITTING.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    builder.build(app)?;
    Ok(())
}

/// Fenster holen — anders als [`present_window`] IMMER, denn hier hat der Nutzer
/// selbst danach gefragt.
#[cfg(desktop)]
fn show_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn autostart_names_the_appimage_not_its_mount() {
        let file = std::env::temp_dir().join(format!("aregoland-3424-{}.AppImage", std::process::id()));
        fs::write(&file, b"x").unwrap();
        assert_eq!(appimage_file(Some(file.clone().into_os_string())), Some(file.clone()));
        assert_eq!(appimage_file(Some("relative.AppImage".into())), None);
        assert_eq!(appimage_file(Some("/nonexistent/aregoland.AppImage".into())), None);
        assert_eq!(appimage_file(None), None);
        let _ = fs::remove_file(&file);
    }

    #[test]
    fn store_startup_task_script_and_states() {
        let on = super::startup_task_script("AregolandAutostart", true);
        assert!(on.contains("GetAsync('AregolandAutostart')"));
        assert!(on.contains("RequestEnableAsync"));
        assert!(!on.contains("Disable()"));
        let off = super::startup_task_script("AregolandAutostart", false);
        assert!(off.contains("$task.Disable()"));
        assert!(!off.contains("RequestEnableAsync"));
        // The format string's escapes came out as PowerShell braces.
        assert!(on.contains("Where-Object { $_.Name") && !on.contains("{{"));
        assert!(super::startup_task_state_ok(true, "Enabled\r\n"));
        assert!(super::startup_task_state_ok(true, "EnabledByPolicy"));
        assert!(!super::startup_task_state_ok(true, "DisabledByUser"));
        assert!(super::startup_task_state_ok(false, "Disabled"));
        assert!(super::startup_task_state_ok(false, "DisabledByUser"));
        assert!(!super::startup_task_state_ok(false, "Enabled"));
    }

    #[test]
    fn vorgabe_ist_start_mit_pc_und_x_in_den_hintergrund() {
        let d = Behavior::default();
        assert!(d.start_with_system);
        assert!(d.close_to_tray);
    }

    #[test]
    fn kaputte_datei_faellt_auf_die_vorgabe_zurueck() {
        let broken: Behavior = serde_json::from_str("{ das ist kein json").unwrap_or_default();
        assert_eq!(broken, Behavior::default());
    }

    #[test]
    fn gespeicherte_werte_ueberleben_das_lesen() {
        let value = Behavior {
            start_with_system: false,
            close_to_tray: false,
        };
        let text = serde_json::to_string(&value).unwrap();
        // Feldnamen in der Datei sind die der Oberfläche (camelCase) — die
        // Einstellungs-Seite und die Datei sprechen dieselbe Sprache.
        assert!(text.contains("startWithSystem"));
        assert!(text.contains("closeToTray"));
        let back: Behavior = serde_json::from_str(&text).unwrap();
        assert_eq!(back, value);
    }

    #[cfg(desktop)]
    #[test]
    fn nur_aregoland_desselben_nutzers_bekommt_antwort() {
        // Die laufende App holt ihr Fenster nur für ihresgleichen nach vorn.
        assert_eq!(
            answer(&format!("{HELLO}\taras\n"), "aras"),
            Some((format!("{REPLY}\taras"), true))
        );
        // Anderes Windows-Konto auf demselben PC → die Antwort nennt den
        // eigenen Nutzer, kein Fenster; die neue App liest „fremd" und startet
        // normal. Sonst schaltete ein Konto das andere ab.
        assert_eq!(
            answer(&format!("{HELLO}\tmia\n"), "aras"),
            Some((format!("{REPLY}\taras"), false))
        );
        assert_eq!(read_reply(&format!("{REPLY}\taras"), "mia"), Asked::Foreign);
        // Fremdes Programm auf demselben Platz → keine Antwort.
        assert_eq!(answer("HTTP/1.1 200 OK\n", "aras"), None);
        assert_eq!(answer("", "aras"), None);
    }

    /// 6070: a holder that says nothing is not foreign — the new start asks
    /// again instead of opening a second window over the same profile.
    #[cfg(desktop)]
    #[test]
    fn silent_holder_is_asked_again() {
        assert_eq!(read_reply(&format!("{REPLY}\taras\n"), "aras"), Asked::Ours);
        assert_eq!(read_reply("", "aras"), Asked::Silent);
        assert_eq!(read_reply("  \n", "aras"), Asked::Silent);
        assert_eq!(read_reply("HTTP/1.1 400 Bad Request", "aras"), Asked::Foreign);
    }

    /// 6070: a start while the holder is still being built gets its answer —
    /// the answering thread runs before the app exists.
    #[cfg(desktop)]
    #[test]
    fn holder_answers_before_the_app_is_built() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = match listener.local_addr().unwrap() {
            std::net::SocketAddr::V4(a) => a,
            _ => unreachable!(),
        };
        answer_single_instance(listener);
        assert_eq!(ask_holder(addr), Asked::Ours);
        // The flag follows the reply on the holder's thread.
        let until = std::time::Instant::now() + std::time::Duration::from_secs(2);
        while !SHOW_WANTED.load(Ordering::SeqCst) && std::time::Instant::now() < until {
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(SHOW_WANTED.load(Ordering::SeqCst));
        // A caller of another account gets a reply, but no window is wanted.
        SHOW_WANTED.store(false, Ordering::SeqCst);
        let mut stream = std::net::TcpStream::connect(addr).unwrap();
        stream.write_all(format!("{HELLO}\tsomeone-else\n").as_bytes()).unwrap();
        let mut got = String::new();
        let _ = stream.read_to_string(&mut got);
        assert_eq!(read_reply(&got, "someone-else"), Asked::Foreign);
        assert!(!SHOW_WANTED.load(Ordering::SeqCst));
    }

    #[test]
    fn fehlendes_feld_faellt_nicht_still_auf_aus() {
        // Eine ältere Datei (nur ein Feld) darf die andere Einstellung nicht
        // heimlich auf „aus" setzen — serde nimmt sonst den Typ-Default `false`.
        let teil: Result<Behavior, _> = serde_json::from_str(r#"{"closeToTray":false}"#);
        assert!(
            teil.is_err(),
            "unvollständige Datei muss abgelehnt werden (dann greift die Vorgabe), \
             sonst stünde startWithSystem still auf aus"
        );
    }
}
