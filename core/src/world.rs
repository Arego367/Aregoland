//! Which world a profile lives in (N2 frame, 3642j). The test world (dev) and
//! the real world (live) never share a key: every alias the core hands to the
//! platform key store carries the test world's prefix there, the rule of
//! `desktop/tauri-plugin-aregolandnative/src/key_world.rs` and the Kotlin
//! shell's `ShellWorld.keyAlias` (2952mm). And each world keeps its own store
//! file, so a test profile's data never lies in the real one's.

/// The test world's namespace in the platform key store.
pub const TEST_KEY_PREFIX: &str = "testwelt-";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum World {
    /// live — app.aregoland.eu
    Real,
    /// dev — dev.aregoland.eu, the test devices
    Test,
}

impl World {
    /// The key-store alias for `alias` in this world.
    pub fn key_alias(self, alias: &str) -> String {
        match self {
            World::Real => alias.to_string(),
            World::Test => format!("{TEST_KEY_PREFIX}{alias}"),
        }
    }

    /// The store file of a profile in this world (relative to the app's own
    /// data folder). `profile` is the profile's id; anything outside
    /// `[A-Za-z0-9_-]` is refused, so an id can never walk out of the folder.
    pub fn store_file(self, profile: &str) -> Option<String> {
        if profile.is_empty() || !profile.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
            return None;
        }
        let dir = match self {
            World::Real => "real",
            World::Test => "test",
        };
        Some(format!("{dir}/{profile}.sqlite"))
    }
}
