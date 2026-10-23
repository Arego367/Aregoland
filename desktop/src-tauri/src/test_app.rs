//! The test app (3653d, card 0.130; Aras 3653a: „die Test-App nur nachbauen vom
//! Original und diese eine Funktion einfügen").
//!
//! Compiled only when the build had `AREGOLAND_TEST_APP=1` (build.rs sets the
//! cfg `test_app`); the store app carries none of this file. The test app is
//! the same shell under its own identifier (`tauri.test.conf.json`,
//! `tauri.android-test.conf.json`), so the system keeps it apart from the real
//! app — its own data folder, Keystore and push token. What it adds is the one
//! function: its window shows https://dev.aregoland.eu, the test server's page,
//! instead of the embedded bundle, and that page may call the shell's commands
//! (a capability added at start, `test-app/*.json`). `get_world` answers `test`,
//! so the page knows it is the test mode.

use std::sync::atomic::{AtomicU32, Ordering};

pub const TEST_START_URL: &str = "https://dev.aregoland.eu/";

/// The capability for dev's page: what the store app's own page may call, from
/// dev's origin — never the self-updater (it would install the store app).
#[cfg(desktop)]
pub const CAPABILITY: &str = include_str!("../test-app/desktop.json");
#[cfg(mobile)]
pub const CAPABILITY: &str = include_str!("../test-app/android.json");

/// Is this the test server's page? https, dev.aregoland.eu, the default port.
pub fn is_test_url(scheme: &str, host: Option<&str>, port: Option<u16>) -> bool {
    scheme == "https" && host == Some("dev.aregoland.eu") && matches!(port, None | Some(443))
}

/// Where a page that starts to load must go: anything but dev's page goes to
/// dev (the embedded bundle stands for a moment at start; on Android the
/// setup's navigation did not always hold, 3461ef). `None` = it is right.
pub fn page_target(page_is_test: bool) -> Option<&'static str> {
    if page_is_test { None } else { Some(TEST_START_URL) }
}

/// At most a few such corrections per start — a dev that does not load must
/// not turn into a loop of navigations.
static CORRECTIONS: AtomicU32 = AtomicU32::new(0);

pub fn take_correction() -> bool {
    CORRECTIONS.fetch_add(1, Ordering::SeqCst) < 3
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn every_other_page_goes_to_dev() {
        assert_eq!(page_target(false), Some(TEST_START_URL));
        assert_eq!(page_target(true), None);
        assert!(take_correction() && take_correction() && take_correction());
        assert!(!take_correction());
    }

    #[test]
    fn the_capability_is_dev_only_and_never_the_updater() {
        let cap: serde_json::Value = serde_json::from_str(CAPABILITY).expect("capability is json");
        let urls: Vec<&str> = cap["remote"]["urls"].as_array().unwrap().iter().map(|u| u.as_str().unwrap()).collect();
        assert!(!urls.is_empty() && urls.iter().all(|u| u.starts_with("https://dev.aregoland.eu")), "{urls:?}");
        let perms: Vec<&str> = cap["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        assert!(perms.contains(&"allow-get-world"));
        assert!(!perms.iter().any(|p| p.starts_with("updater:")), "{perms:?}");
    }
}
