//! The profile store (N2 frame, 3642j; Vision 1B.2A.3L §1.2 „Local storage").
//!
//! One trait, two homes:
//!
//! * **native** — one SQLite file per profile and world
//!   ([`crate::world::World::store_file`]), every value sealed at rest with
//!   AES-256-GCM under the key the platform key store gives the app (the
//!   `mirror_seal` pattern: AndroidKeyStore, Keychain, DPAPI, Secret Service).
//!   The key name is the associated data, so a sealed value moved to another
//!   key does not open. See [`sqlite::SqliteStore`].
//! * **WebAssembly** — the browser storage the web app uses today, through the
//!   web's own store door (`src/app/lib/local-store.ts`), which already seals
//!   what it must. See `crate::wasm`.
//!
//! The trait takes only a [`LocalKey`]: what the core writes has its reach
//! answered (card 0.78).

use std::collections::BTreeMap;
use std::sync::Mutex;

use crate::doors::{KeyFamily, LocalKey};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoreError {
    /// The storage below refused or failed (full disk, quota, I/O).
    Backend(String),
    /// A sealed value did not open: wrong key, changed bytes, or moved to
    /// another key name. Never answered with a guess.
    Sealed(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StoreError::Backend(e) => write!(f, "store: {e}"),
            StoreError::Sealed(e) => write!(f, "store: sealed value does not open: {e}"),
        }
    }
}

impl std::error::Error for StoreError {}

/// What a profile keeps on this device. Values are bytes; the web's string
/// values are their UTF-8.
pub trait Store: Send + Sync {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError>;
    /// What the store really holds, without a write it refused. The web keeps
    /// a refused write on a shelf for a later try and `get` reads it there
    /// (a queue must not look empty because enqueuing failed); a permission —
    /// the age level — must not open on a write that never landed (card 2
    /// 2.5.1b, `loadFsk`). Stores without such a shelf answer as `get`.
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.get(key)
    }
    /// 4226: a number that stays the same as long as [`Store::get`] would
    /// answer the same text, so a reader holding a parsed view can skip the
    /// copy of a large value. `None`: this store cannot tell cheaply — read
    /// and compare. The web's door answers it from its own reads (a text it
    /// handed out keeps its number); a stamp never says "unchanged" for a
    /// changed text, whoever wrote it.
    fn stamp(&self, _key: &LocalKey) -> Option<u64> {
        None
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError>;
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError>;
    /// Every stored member of a family, sorted by name.
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError>;
}

/// A store in memory — for tests and for a profile that must leave no trace.
#[derive(Default)]
pub struct MemoryStore {
    rows: Mutex<BTreeMap<String, Vec<u8>>>,
}

impl MemoryStore {
    pub fn new() -> MemoryStore {
        MemoryStore::default()
    }
}

impl Store for MemoryStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.rows.lock().unwrap().get(key.name()).cloned())
    }

    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        self.rows.lock().unwrap().insert(key.name().to_string(), value.to_vec());
        Ok(())
    }

    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.rows.lock().unwrap().remove(key.name());
        Ok(())
    }

    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        let rows = self.rows.lock().unwrap();
        Ok(rows
            .range(family.prefix().to_string()..)
            .take_while(|(k, _)| k.starts_with(family.prefix()))
            .filter(|(k, _)| k.len() > family.prefix().len())
            .map(|(k, _)| family.key(&k[family.prefix().len()..]))
            .collect())
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub mod sqlite {
    //! The native store: SQLite, every value sealed with AES-256-GCM.

    use std::path::Path;
    use std::sync::Mutex;

    use rusqlite::{params, Connection, OptionalExtension};
    use zeroize::Zeroizing;

    use super::{Store, StoreError};
    use crate::crypto::{self, CryptoError};
    use crate::doors::{KeyFamily, LocalKey};

    /// Format byte in front of every sealed value: v1 = 12-byte nonce, then
    /// AES-256-GCM ciphertext with the 16-byte tag; AAD = the key name.
    const SEAL_V1: u8 = 1;

    pub struct SqliteStore {
        db: Mutex<Connection>,
        seal_key: Zeroizing<[u8; 32]>,
    }

    fn backend(e: rusqlite::Error) -> StoreError {
        StoreError::Backend(e.to_string())
    }

    impl SqliteStore {
        /// Opens (or creates) the store file. `seal_key` comes from the
        /// platform key store and never lies in the file.
        pub fn open(path: &Path, seal_key: &[u8; 32]) -> Result<SqliteStore, StoreError> {
            SqliteStore::with(Connection::open(path).map_err(backend)?, seal_key)
        }

        /// A store that lives only in memory (tests).
        pub fn in_memory(seal_key: &[u8; 32]) -> Result<SqliteStore, StoreError> {
            SqliteStore::with(Connection::open_in_memory().map_err(backend)?, seal_key)
        }

        fn with(db: Connection, seal_key: &[u8; 32]) -> Result<SqliteStore, StoreError> {
            // WAL: a crash mid-write leaves the last committed state; the
            // journal lies beside the file and holds sealed values only.
            db.pragma_update(None, "journal_mode", "WAL").map_err(backend)?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS kv (name TEXT PRIMARY KEY NOT NULL, value BLOB NOT NULL) WITHOUT ROWID;")
                .map_err(backend)?;
            Ok(SqliteStore { db: Mutex::new(db), seal_key: Zeroizing::new(*seal_key) })
        }

        fn seal(&self, name: &str, value: &[u8]) -> Result<Vec<u8>, StoreError> {
            let nonce = crypto::random::<12>().map_err(|e| StoreError::Backend(e.to_string()))?;
            let ct = crypto::aes_gcm_encrypt(&self.seal_key[..], &nonce, name.as_bytes(), value)
                .map_err(|e: CryptoError| StoreError::Sealed(e.to_string()))?;
            let mut out = Vec::with_capacity(1 + 12 + ct.len());
            out.push(SEAL_V1);
            out.extend_from_slice(&nonce);
            out.extend_from_slice(&ct);
            Ok(out)
        }

        fn open_value(&self, name: &str, sealed: &[u8]) -> Result<Vec<u8>, StoreError> {
            if sealed.len() < 1 + 12 + 16 || sealed[0] != SEAL_V1 {
                return Err(StoreError::Sealed(format!("{name}: unknown seal format")));
            }
            crypto::aes_gcm_decrypt(&self.seal_key[..], &sealed[1..13], name.as_bytes(), &sealed[13..])
                .map(|v| v.to_vec())
                .map_err(|_| StoreError::Sealed(name.to_string()))
        }
    }

    // The connection's lock is taken poison-tolerant: a fresh model after a
    // caught panic (`ffi::AppCore::on_model`, 6409) keeps this store, and
    // every statement is whole on its own — a panic never leaves one half-run.
    impl Store for SqliteStore {
        fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
            let row: Option<Vec<u8>> = self
                .db
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .query_row("SELECT value FROM kv WHERE name = ?1", params![key.name()], |r| r.get(0))
                .optional()
                .map_err(backend)?;
            row.map(|s| self.open_value(key.name(), &s)).transpose()
        }

        fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
            let sealed = self.seal(key.name(), value)?;
            self.db
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .execute("INSERT INTO kv (name, value) VALUES (?1, ?2) ON CONFLICT(name) DO UPDATE SET value = excluded.value", params![key.name(), sealed])
                .map_err(backend)?;
            Ok(())
        }

        fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
            self.db.lock().unwrap_or_else(|p| p.into_inner()).execute("DELETE FROM kv WHERE name = ?1", params![key.name()]).map_err(backend)?;
            Ok(())
        }

        fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
            let db = self.db.lock().unwrap_or_else(|p| p.into_inner());
            // Range instead of LIKE: `_` and `%` are common in our prefixes.
            let mut st = db.prepare("SELECT name FROM kv WHERE name > ?1 ORDER BY name").map_err(backend)?;
            let rows = st.query_map(params![family.prefix()], |r| r.get::<_, String>(0)).map_err(backend)?;
            let mut out = Vec::new();
            for name in rows {
                let name = name.map_err(backend)?;
                if !name.starts_with(family.prefix()) {
                    break;
                }
                out.push(family.key(&name[family.prefix().len()..]));
            }
            Ok(out)
        }
    }
}
