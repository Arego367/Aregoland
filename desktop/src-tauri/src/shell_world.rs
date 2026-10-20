//! The two worlds of one install (3461y; the Android twin is
//! native/android/.../core/ShellWorld.kt, the Apple one ShellWorld.swift,
//! contract 0.91 `get_world`/`set_world`, card 0.130).
//!
//! Aras 3461l: the switch „Testumgebung" only changes the server, and nothing
//! done in the test world ever touches the real one.
//!
//!  - `Live`: the embedded bundle, as always.
//!  - `Test`: the window shows https://dev.aregoland.eu — the code that is on
//!    dev, not the code of this release. Its own origin gives it its own web
//!    storage.
//!
//! What the web view does not separate by origin, the shell separates here:
//! the app store gets its own folder, and a command is answered only when the
//! page that asks belongs to the world this start runs in (`admit`). The test
//! world's page gets only the commands that hold no real-world state; the
//! cloud root folder (`desktop_*`), the updater and the window behaviour stay
//! the real world's.

use std::path::Path;
use std::sync::atomic::{AtomicU32, AtomicU8, Ordering};
use std::sync::OnceLock;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum World {
    Live,
    Test,
}

impl World {
    pub fn wire(self) -> &'static str {
        match self {
            World::Live => "live",
            World::Test => "test",
        }
    }

    pub fn from_wire(s: &str) -> Option<World> {
        match s {
            "live" => Some(World::Live),
            "test" => Some(World::Test),
            _ => None,
        }
    }

    /// The app store's folder: the real world keeps its name.
    pub fn store_dir(self, base: &str) -> String {
        match self {
            World::Live => base.to_string(),
            World::Test => format!("{base}-test"),
        }
    }
}

pub const TEST_START_URL: &str = "https://dev.aregoland.eu/";
/// The file under the app data folder that holds the world word.
pub const WORLD_FILE: &str = "shell-world";
/// Where the own-data copy lies in the test world's store (the page's SHELL_COPY_KEY).
pub const TEST_COPY_KEY: &str = "testwelt/kopie.json";
pub const TEST_COPY_MAX_BYTES: usize = 8 * 1024 * 1024;

/// The app commands the test world's page may call — none that holds real-world state.
pub const TEST_COMMANDS: &[&str] = &[
    "app_storage_write",
    "app_storage_read",
    "app_storage_stat",
    "app_storage_delete",
    "app_storage_rename",
    "app_storage_list",
    "native_http_request",
    "ota_staged_version",
    "ota_check_now",
    "regal_answer",
    "get_world",
    "set_world",
];

/// Is this the test world's page? https, dev.aregoland.eu, the default port.
pub fn is_test_url(scheme: &str, host: Option<&str>, port: Option<u16>) -> bool {
    scheme == "https" && host == Some("dev.aregoland.eu") && matches!(port, None | Some(443))
}

/// May `cmd` be answered for a page of the test world (`from_test`) in `world`?
/// A page of the other world gets nothing — it is told the command is missing.
pub fn admit(world: World, from_test: bool, cmd: &str) -> Result<(), String> {
    let ok = match (world, from_test) {
        (World::Live, false) => true,
        (World::Test, true) => TEST_COMMANDS.contains(&cmd),
        _ => false,
    };
    if ok { Ok(()) } else { Err(format!("command {cmd} not found")) }
}

/// 0 = live, 1 = test. Read once at start; on a phone `set_world` changes it
/// in place (3461ef), on the desktop the shell starts anew instead.
static CURRENT: AtomicU8 = AtomicU8::new(0);

/// The world this shell runs in now.
pub fn current() -> World {
    if CURRENT.load(Ordering::SeqCst) == 1 { World::Test } else { World::Live }
}

fn set_current(world: World) {
    CURRENT.store(if world == World::Test { 1 } else { 0 }, Ordering::SeqCst);
    // 2952mm: the Keystore namespace follows the world (the plugin's key_world).
    tauri_plugin_aregolandnative::key_world::set_test_world(world == World::Test);
}

pub fn init(data_root: &Path) -> World {
    let w = std::fs::read_to_string(data_root.join(WORLD_FILE))
        .ok()
        .and_then(|s| World::from_wire(s.trim()))
        .unwrap_or(World::Live);
    set_current(w);
    current()
}

/// 3461ef — a phone switches without a new start: Android ends the process on
/// `restart` and does not bring it back (the Galaxy A17 stayed closed after
/// „Neu starten"), so the window goes over to the other world's page instead.
pub fn switch_to(world: World) {
    set_current(world);
}

/// The bundle's own start address as this shell serves it (Android
/// `http://tauri.localhost/`, the desktop `tauri://localhost/`), noted from its
/// first page — the way back from the test world on a phone.
static BUNDLE_START: OnceLock<String> = OnceLock::new();

pub fn note_bundle_page(scheme: &str, host: Option<&str>) {
    let Some(host) = host else { return };
    if scheme == "tauri" || host.ends_with("localhost") {
        let _ = BUNDLE_START.set(format!("{scheme}://{host}/"));
    }
}

pub fn bundle_start() -> Option<String> {
    BUNDLE_START.get().cloned()
}

/// 3461ef — where the window must go when a page starts to load: the test
/// world shows dev's page, the real world the bundle. `None` = it is right.
/// On Android the start's navigation to dev did not hold (the bundle's page
/// stayed, refused every command, and the switch vanished from Diagnose).
pub fn page_target(world: World, page_is_test: bool, bundle: Option<&str>) -> Option<String> {
    match (world, page_is_test) {
        (World::Test, false) => Some(TEST_START_URL.to_string()),
        (World::Live, true) => bundle.map(str::to_string),
        _ => None,
    }
}

/// At most a few such corrections per start — a dev that does not load must
/// not turn into a loop of navigations.
static CORRECTIONS: AtomicU32 = AtomicU32::new(0);

pub fn take_correction() -> bool {
    CORRECTIONS.fetch_add(1, Ordering::SeqCst) < 3
}

pub fn save(data_root: &Path, world: World) -> Result<(), String> {
    std::fs::create_dir_all(data_root).map_err(|e| format!("mkdir: {e}"))?;
    std::fs::write(data_root.join(WORLD_FILE), world.wire()).map_err(|e| format!("write: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_folders_are_apart() {
        assert_eq!(World::Live.store_dir("app-store"), "app-store");
        assert_eq!(World::Test.store_dir("app-store"), "app-store-test");
    }

    #[test]
    fn only_dev_over_https_is_the_test_page() {
        assert!(is_test_url("https", Some("dev.aregoland.eu"), None));
        assert!(is_test_url("https", Some("dev.aregoland.eu"), Some(443)));
        assert!(!is_test_url("http", Some("dev.aregoland.eu"), None));
        assert!(!is_test_url("https", Some("dev.aregoland.com"), None));
        assert!(!is_test_url("https", Some("app.aregoland.eu"), None));
        assert!(!is_test_url("https", Some("dev.aregoland.eu"), Some(8443)));
        assert!(!is_test_url("tauri", Some("localhost"), None));
    }

    #[test]
    fn a_page_of_the_other_world_gets_nothing() {
        assert!(admit(World::Live, false, "desktop_write_file").is_ok());
        assert!(admit(World::Live, true, "app_storage_read").is_err());
        assert!(admit(World::Test, false, "app_storage_read").is_err());
        assert!(admit(World::Test, true, "app_storage_read").is_ok());
        assert!(admit(World::Test, true, "set_world").is_ok());
    }

    #[test]
    fn the_test_world_keeps_off_the_real_worlds_state() {
        for cmd in ["desktop_set_root_folder", "desktop_write_file", "desktop_read_file", "desktop_delete_file", "desktop_set_behavior", "desktop_present_window"] {
            assert_eq!(admit(World::Test, true, cmd), Err(format!("command {cmd} not found")));
        }
    }

    #[test]
    fn a_page_goes_to_its_world() {
        assert_eq!(page_target(World::Test, false, Some("http://tauri.localhost/")), Some(TEST_START_URL.to_string()));
        assert_eq!(page_target(World::Test, true, None), None);
        assert_eq!(page_target(World::Live, true, Some("http://tauri.localhost/")), Some("http://tauri.localhost/".to_string()));
        assert_eq!(page_target(World::Live, true, None), None);
        assert_eq!(page_target(World::Live, false, None), None);
        assert!(take_correction() && take_correction() && take_correction());
        assert!(!take_correction());
    }

    #[test]
    fn world_words_read_back() {
        assert_eq!(World::from_wire("live"), Some(World::Live));
        assert_eq!(World::from_wire("test"), Some(World::Test));
        assert_eq!(World::from_wire("dev"), None);
    }
}
