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

/// Why a store did not take a write (4477aeq); what helps depends on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// No room left on the device: making room helps.
    Full,
    /// Anything else (a file that cannot be written): it does not.
    Other,
}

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
    /// Whether a write to one of `keys` was refused and still would be: a
    /// state, not an event — it ends once that key goes through or there is
    /// room again (card 0 0.48, 4477aeq). The web's door keeps this itself
    /// (`localWriteFailure`), so its store answers `None` here.
    fn refused(&self, _keys: &[&LocalKey]) -> Option<Refusal> {
        None
    }
    /// How many writes this store refused on the calling thread so far. The
    /// difference around a piece of work tells whether something of it was
    /// not kept. Always 0 where the door keeps a refused write for a later
    /// try (the web's shelf).
    fn refusals(&self) -> u64 {
        0
    }
    /// Whether there is room for a piece of work that writes in more than one
    /// place, asked before its first write: on a full device the first one
    /// can still go through and the rest is lost (4477ajr). With no room it
    /// counts as a refused write ([`Store::refusals`]) and as the state of
    /// every key ([`Store::refused`]) until there is some again. `true` where
    /// the store cannot tell.
    fn need_room(&self) -> bool {
        true
    }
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

    use std::cell::Cell;
    use std::collections::BTreeMap;
    use std::path::Path;
    use std::sync::Mutex;

    use rusqlite::{params, Connection, ErrorCode, OptionalExtension};
    use zeroize::Zeroizing;

    use super::{Refusal, Store, StoreError};
    use crate::crypto::{self, CryptoError};
    use crate::doors::{KeyFamily, LocalKey};

    /// Format byte in front of every sealed value: v1 = 12-byte nonce, then
    /// AES-256-GCM ciphertext with the 16-byte tag; AAD = the key name.
    const SEAL_V1: u8 = 1;

    /// The row [`SqliteStore::has_room`] writes and removes again. No declared
    /// key and no family starts with this character. In `refused` it stands
    /// for the device itself ([`Store::need_room`]).
    const TRY_ROW: &str = "\u{0}room";

    /// What a try writes beyond the refused value. The refused size alone can
    /// fit into what the store's own files have left over, or into what a full
    /// device frees for a moment: the refusal was then over for a minute while
    /// the next save failed again (4477afs).
    const ROOM_TO_SPARE: usize = 1024 * 1024;

    /// What features that are gone left in the file, removed as it opens (the
    /// web's `former-stores.ts`). 6791bb: the family points.
    const FORMER_KEYS: [&str; 1] = ["aregoland_family_rewards"];

    thread_local! {
        /// [`Store::refusals`]: two threads writing at once do not take each
        /// other's refusal for their own.
        static REFUSED: Cell<u64> = const { Cell::new(0) };
    }

    pub struct SqliteStore {
        db: Mutex<Connection>,
        seal_key: Zeroizing<[u8; 32]>,
        /// The keys whose last write was refused: why, and how many bytes it had.
        refused: Mutex<BTreeMap<String, (Refusal, usize)>>,
    }

    fn backend(e: rusqlite::Error) -> StoreError {
        StoreError::Backend(e.to_string())
    }

    /// A full device shows as an I/O failure too: the shared memory file
    /// beside the store cannot grow either.
    fn why(e: &rusqlite::Error) -> Refusal {
        match e.sqlite_error_code() {
            Some(ErrorCode::DiskFull | ErrorCode::SystemIoFailure) => Refusal::Full,
            _ => Refusal::Other,
        }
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
            for key in FORMER_KEYS {
                // Refused on a full device: the next start removes it.
                let _ = db.execute("DELETE FROM kv WHERE name = ?1", params![key]);
            }
            Ok(SqliteStore { db: Mutex::new(db), seal_key: Zeroizing::new(*seal_key), refused: Mutex::default() })
        }

        /// One write's outcome noted: a key that went through is no longer
        /// refused, a refused one is until it goes through or there is room.
        fn noted(&self, name: &str, size: usize, done: rusqlite::Result<usize>) -> Result<(), StoreError> {
            let mut refused = self.refused.lock().unwrap_or_else(|p| p.into_inner());
            match done {
                Ok(_) => {
                    refused.remove(name);
                    Ok(())
                }
                Err(e) => {
                    refused.insert(name.to_string(), (why(&e), size));
                    REFUSED.with(|n| n.set(n.get() + 1));
                    Err(backend(e))
                }
            }
        }

        /// Whether `size` bytes go in now with [`ROOM_TO_SPARE`]. Tried, not
        /// computed: only a write that went through proves that there is room.
        fn has_room(&self, size: usize) -> bool {
            let db = self.db.lock().unwrap_or_else(|p| p.into_inner());
            let size = i64::try_from(size.saturating_add(ROOM_TO_SPARE)).unwrap_or(i64::MAX);
            let went = db.execute("INSERT OR REPLACE INTO kv (name, value) VALUES (?1, zeroblob(?2))", params![TRY_ROW, size]).is_ok();
            // Left over by a removal that failed, the next try replaces it.
            let _ = db.execute("DELETE FROM kv WHERE name = ?1", params![TRY_ROW]);
            went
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
            let done = self
                .db
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .execute("INSERT INTO kv (name, value) VALUES (?1, ?2) ON CONFLICT(name) DO UPDATE SET value = excluded.value", params![key.name(), sealed]);
            self.noted(key.name(), sealed.len(), done)
        }

        fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
            // On a full device a removal can be refused too: it goes to the journal first.
            let done = self.db.lock().unwrap_or_else(|p| p.into_inner()).execute("DELETE FROM kv WHERE name = ?1", params![key.name()]);
            self.noted(key.name(), 0, done)
        }

        fn refused(&self, keys: &[&LocalKey]) -> Option<Refusal> {
            let ours = |all: &BTreeMap<String, (Refusal, usize)>| -> Option<(Refusal, usize)> {
                let hits: Vec<(Refusal, usize)> = keys.iter().map(|k| k.name()).chain([TRY_ROW]).filter_map(|k| all.get(k).copied()).collect();
                let size = hits.iter().map(|h| h.1).max()?;
                Some((if hits.iter().any(|h| h.0 == Refusal::Full) { Refusal::Full } else { Refusal::Other }, size))
            };
            let (refusal, size) = ours(&*self.refused.lock().unwrap_or_else(|p| p.into_inner()))?;
            if !self.has_room(size) {
                return Some(refusal);
            }
            // Room for the largest of them is room for every smaller one.
            let mut all = self.refused.lock().unwrap_or_else(|p| p.into_inner());
            all.retain(|_, kept| kept.1 > size);
            ours(&*all).map(|(r, _)| r)
        }

        fn refusals(&self) -> u64 {
            REFUSED.with(Cell::get)
        }

        fn need_room(&self) -> bool {
            let room = self.has_room(0);
            let mut refused = self.refused.lock().unwrap_or_else(|p| p.into_inner());
            if room {
                refused.remove(TRY_ROW);
            } else {
                refused.insert(TRY_ROW.to_string(), (Refusal::Full, 0));
                REFUSED.with(|n| n.set(n.get() + 1));
            }
            room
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
