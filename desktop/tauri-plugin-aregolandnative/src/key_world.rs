//! 2952mm: the test world's own Keystore namespace (Aras 2952ml: dev is a
//! second live — a test phone uses the hardware key there as live does).
//!
//! The Keystore holds the real account's key, so a key the test world's page
//! names must never be the real world's: every alias it sends reaches the
//! Keystore as `testwelt-<alias>` — the same prefix as the Kotlin shell's
//! `ShellWorld.keyAlias`. The page that asks counts as the test world's when
//! the shell runs in the test world (set by the app's `shell_world`) OR the
//! page itself is dev's (`https://dev.aregoland.eu`): a phone switches in
//! place, so for a moment the old page still stands under the new world, and
//! then the prefix is the side to err on.

use std::sync::atomic::{AtomicBool, Ordering};

/// The test world's Keystore namespace.
pub const TEST_KEY_PREFIX: &str = "testwelt-";

static TEST_WORLD: AtomicBool = AtomicBool::new(false);

/// The app tells the plugin which world this shell runs in now.
pub fn set_test_world(on: bool) {
    TEST_WORLD.store(on, Ordering::SeqCst);
}

/// Is (scheme, host, port) dev's page? Mirrors `shell_world::is_test_url`.
pub fn is_test_page(scheme: &str, host: Option<&str>, port: Option<u16>) -> bool {
    scheme == "https" && host == Some("dev.aregoland.eu") && matches!(port, None | Some(443))
}

/// The Keystore alias for the alias a page named.
pub fn key_alias(test: bool, alias: &str) -> String {
    if test { format!("{TEST_KEY_PREFIX}{alias}") } else { alias.to_string() }
}

/// Does the asking page belong to the test world? An unreadable page address
/// counts as the test world's — never the real key on a doubt.
pub fn asks_from_test(page: Option<&tauri::Url>) -> bool {
    TEST_WORLD.load(Ordering::SeqCst)
        || page.map_or(true, |u| is_test_page(u.scheme(), u.host_str(), u.port()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_test_world_has_its_own_key_names() {
        let real = "aregoland-identity-0123456789abcdef";
        assert_eq!(key_alias(false, real), real);
        assert_ne!(key_alias(true, real), real);
        for sent in [real, "", "testwelt-x", "../aregoland-identity-0123456789abcdef"] {
            let got = key_alias(true, sent);
            assert!(got.starts_with(TEST_KEY_PREFIX) && got != real, "{sent}");
        }
    }

    #[test]
    fn dev_page_or_test_world_asks_from_test() {
        let dev: tauri::Url = "https://dev.aregoland.eu/".parse().unwrap();
        let bundle: tauri::Url = "http://tauri.localhost/".parse().unwrap();
        let other_port: tauri::Url = "https://dev.aregoland.eu:8443/".parse().unwrap();
        set_test_world(false);
        assert!(asks_from_test(Some(&dev)));
        assert!(!asks_from_test(Some(&bundle)));
        assert!(!asks_from_test(Some(&other_port)));
        assert!(asks_from_test(None));
        set_test_world(true);
        assert!(asks_from_test(Some(&bundle)));
        set_test_world(false);
    }
}
