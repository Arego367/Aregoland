//! ATTACK: the diary is private and sealed (3642y; card 12.9, 3406). Someone
//! with a copy of the device's storage (a backup, an opened phone) changes,
//! moves or swaps sealed records — without the at-rest key, which stays in
//! the platform's key store. And a store that refuses a write must never
//! cost an entry.
//!
//! 1. Entries in the native store (SQLite, every value sealed under its key
//!    name): a changed byte, the sealed settings moved under the entries'
//!    name, another device's key — nothing opens, and no writer then writes
//!    a list that would drop the entries it could not read; the orphan sweep
//!    deletes nothing.
//! 2. A sealed media record: every byte of IV and data changed, the record
//!    moved under another id, another key, a head that is no sealed value —
//!    it never opens (reads as „not here", the retrieval path fetches it).
//! 3. A store that refuses: a refused save, delete, removal from an own
//!    device or incoming entry leaves every entry where it was; a refused
//!    delete names no media to throw away; a refused want write sends no
//!    want, a refused withdrawal keeps the want.
//!
//! Runs as: cargo test --test attack_diary   (in core/)

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::cards::diary::media::{self, DiaryMedia, StoredMedia};
use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::formats::sealed_store::{decode_idb_value, IdbValue};
use aregoland_core::store::sqlite::SqliteStore;
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SEAL: [u8; 32] = [7; 32];
const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z

fn model(store: Arc<dyn Store>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::fixed(NOW) })
}

fn act(m: &mut AppModel, a: Value) -> Result<Value, CoreError> {
    m.act(Card::Diary, a)
}

fn ask(m: &AppModel, q: Value) -> Result<Value, CoreError> {
    m.query(Card::Diary, q)
}

fn save(m: &mut AppModel, text: &str, id: &str, photos: &[&str]) -> Result<Value, CoreError> {
    act(m, json!({ "entries": { "op": "save", "input": json!({ "text": text, "mood": 3, "photos": photos }).to_string(), "newId": id } }))
}

fn load(m: &AppModel) -> Result<Value, CoreError> {
    ask(m, json!({ "entries": { "q": "load" } })).map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap())
}

fn scratch(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("attack-diary-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("profile.sqlite")
}

fn raw_entries(path: &PathBuf) -> Vec<u8> {
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.query_row("SELECT value FROM kv WHERE name = ?1", rusqlite::params![keys::AREGOLAND_DIARY_ENTRIES.name()], |r| r.get(0)).unwrap()
}

/// Every writer and the sweep against a store whose entries do not open.
fn nothing_writes_over_unreadable_entries(m: &mut AppModel, path: &PathBuf, what: &str) {
    let before = raw_entries(path);
    assert!(matches!(load(m), Err(CoreError::Store(StoreError::Sealed(_)))), "{what}: the entries read as an error, not as „none“");
    assert!(save(m, "neu", "dia-neu", &[]).is_err(), "{what}: a save over unreadable entries");
    assert!(act(m, json!({ "entries": { "op": "delete", "id": "dia-a" } })).is_err(), "{what}: a delete");
    assert!(act(m, json!({ "entries": { "op": "remove", "id": "dia-a" } })).is_err(), "{what}: a removal");
    assert!(act(m, json!({ "entries": { "op": "incoming", "entry": json!({ "id": "dia-x", "updatedAt": "2030-01-01T00:00:00.000Z" }).to_string() } })).is_err(), "{what}: an incoming entry");
    // Nothing is an orphan when the entries cannot be read.
    assert_eq!(act(m, json!({ "wants": { "op": "sweep", "keep": [], "now": NOW as f64 } })).unwrap(), Value::Null, "{what}: the sweep");
    let gone = ask(m, json!({ "wants": { "q": "orphans", "referenced": [], "media": [{ "id": "p1", "storedAt": "2020-01-01T00:00:00.000Z" }], "now": NOW as f64 } })).unwrap();
    assert_eq!(gone, Value::Null, "{what}: no medium is swept");
    assert_eq!(raw_entries(path), before, "{what}: the sealed entries were written over");
}

#[test]
fn a_tampered_or_foreign_sealed_entry_never_opens() {
    let path = scratch("tamper");
    {
        let mut m = model(Arc::new(SqliteStore::open(&path, &SEAL).unwrap()));
        save(&mut m, "Mein Tag", "dia-a", &["p1"]).unwrap();
        save(&mut m, "Noch einer", "dia-b", &[]).unwrap();
        act(&mut m, json!({ "questions": { "op": "enabled", "on": true } })).unwrap();
        assert_eq!(load(&m).unwrap().as_array().unwrap().len(), 2);
    }
    // The file holds no entry text.
    let file = std::fs::read(&path).unwrap();
    assert!(!file.windows(8).any(|w| w == b"Mein Tag"), "plain text in the store file");

    // Another device's key opens nothing.
    let mut other = model(Arc::new(SqliteStore::open(&path, &[9; 32]).unwrap()));
    nothing_writes_over_unreadable_entries(&mut other, &path, "another key");

    // Every byte of the sealed entries changed, one at a time.
    let good = raw_entries(&path);
    for i in [0, 1, 6, 12, 13, good.len() / 2, good.len() - 17, good.len() - 1] {
        let mut bad = good.clone();
        bad[i] ^= 0x20;
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute("UPDATE kv SET value = ?1 WHERE name = ?2", rusqlite::params![bad, keys::AREGOLAND_DIARY_ENTRIES.name()]).unwrap();
        drop(conn);
        let mut m = model(Arc::new(SqliteStore::open(&path, &SEAL).unwrap()));
        nothing_writes_over_unreadable_entries(&mut m, &path, &format!("byte {i} changed"));
    }

    // The sealed settings moved under the entries' name (a foreign record).
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute(
        "UPDATE kv SET value = (SELECT value FROM kv WHERE name = ?1) WHERE name = ?2",
        rusqlite::params![keys::AREGOLAND_DIARY_SETTINGS.name(), keys::AREGOLAND_DIARY_ENTRIES.name()],
    )
    .unwrap();
    drop(conn);
    let mut m = model(Arc::new(SqliteStore::open(&path, &SEAL).unwrap()));
    nothing_writes_over_unreadable_entries(&mut m, &path, "a foreign record");

    // Put the true record back: everything is there again.
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute("UPDATE kv SET value = ?1 WHERE name = ?2", rusqlite::params![good, keys::AREGOLAND_DIARY_ENTRIES.name()]).unwrap();
    drop(conn);
    let m = model(Arc::new(SqliteStore::open(&path, &SEAL).unwrap()));
    let list = load(&m).unwrap();
    assert_eq!(list.as_array().unwrap().iter().map(|e| e["id"].clone()).collect::<Vec<_>>(), vec![json!("dia-a"), json!("dia-b")], "same day and creation time: the stored order");
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

fn sample() -> DiaryMedia {
    DiaryMedia {
        id: "dm-1".into(),
        kind: "photo".into(),
        data_url: "data:image/jpeg;base64,/9j/geheim".into(),
        preview: Some("data:image/jpeg;base64,mini".into()),
        stored_at: "2026-10-21T12:00:00.000Z".into(),
    }
}

#[test]
fn a_tampered_or_moved_media_record_never_opens() {
    let key = [3u8; 32];
    let sealed = media::seal(&key, &sample()).unwrap();
    let good = StoredMedia::Sealed(sealed.clone());
    assert_eq!(media::open(&key, &good), Some(sample()), "the true record opens");
    // The bytes never lie in the record in the clear.
    let text = aregoland_core::formats::sealed_store::encode_idb_value(&media::to_idb(&sealed)).to_string();
    assert!(!text.contains("geheim") && !text.contains("data:image"), "plain text in the record");

    for i in 0..sealed.head.iv.len() {
        let mut x = sealed.clone();
        x.head.iv[i] ^= 1;
        assert_eq!(media::open(&key, &StoredMedia::Sealed(x)), None, "iv byte {i} changed still opens");
    }
    for i in 0..sealed.head.data.len() {
        let mut x = sealed.clone();
        x.head.data[i] ^= 1;
        assert_eq!(media::open(&key, &StoredMedia::Sealed(x)), None, "data byte {i} changed still opens");
    }
    for cut in 0..sealed.head.data.len() {
        let mut x = sealed.clone();
        x.head.data.truncate(cut);
        assert_eq!(media::open(&key, &StoredMedia::Sealed(x)), None, "cut at {cut} still opens");
    }
    // Copied under another id: the associated data names the id.
    let mut moved = sealed.clone();
    moved.id = "dm-2".into();
    assert_eq!(media::open(&key, &StoredMedia::Sealed(moved)), None, "a record moved to another id opens");
    // Another device's key.
    assert_eq!(media::open(&[4u8; 32], &good), None, "another key opens the record");
    // Another record's head under this id.
    let other = media::seal(&key, &DiaryMedia { id: "dm-9".into(), ..sample() }).unwrap();
    let swapped = StoredMedia::Sealed(media::SealedMedia { head: other.head, ..sealed.clone() });
    assert_eq!(media::open(&key, &swapped), None, "a head swapped in from another record opens");

    // A head that is no sealed value is refused, never read as plaintext.
    let mut v = aregoland_core::formats::sealed_store::encode_idb_value(&media::to_idb(&sealed));
    v["sealed"]["head"] = json!({ "dataUrl": "data:image/jpeg;base64,untergeschoben" });
    assert!(media::from_idb(&decode_idb_value(&v).unwrap()).is_err(), "a plaintext head passes as sealed");
    v["sealed"]["head"] = json!({ "iv": { "__u8": "AAAA" }, "data": { "__ab": "AAAA" } });
    assert!(media::from_idb(&decode_idb_value(&v).unwrap()).is_err(), "a short iv passes");
    assert!(media::from_idb(&IdbValue::Null).is_err());
}

/// A browser store that refuses every write while `full` (no shelf: what
/// lies there is what it holds).
#[derive(Default)]
struct Refusing {
    inner: MemoryStore,
    full: AtomicBool,
}

impl Store for Refusing {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

#[test]
fn a_refused_write_never_loses_an_entry() {
    let store = Arc::new(Refusing::default());
    let mut m = model(store.clone());
    save(&mut m, "Erster", "dia-a", &["p1"]).unwrap();
    save(&mut m, "Zweiter", "dia-b", &["p2"]).unwrap();
    act(&mut m, json!({ "wants": { "op": "request", "missing": ["p9"] } })).unwrap();
    let entries = || store.inner.get(&keys::AREGOLAND_DIARY_ENTRIES).unwrap();
    let wants = || store.inner.get(&keys::AREGOLAND_DIARY_MEDIA_WANTS).unwrap();
    let (e0, w0) = (entries(), wants());
    store.full.store(true, Ordering::SeqCst);

    // A refused save answers „lies nowhere" (the composer keeps the text).
    assert_eq!(save(&mut m, "Dritter", "dia-c", &[]).unwrap(), json!({ "entry": null }));
    // A refused change of an existing entry.
    let edit = json!({ "id": "dia-a", "text": "geändert", "mood": 1 }).to_string();
    assert_eq!(act(&mut m, json!({ "entries": { "op": "save", "input": edit } })).unwrap(), json!({ "entry": null }));
    // A refused delete: the entry stays, and no medium may go.
    let done = act(&mut m, json!({ "entries": { "op": "delete", "id": "dia-a" } })).unwrap();
    assert_eq!(done, json!({ "removed": false }), "a refused delete names media to throw away");
    let done = act(&mut m, json!({ "entries": { "op": "remove", "id": "dia-b" } })).unwrap();
    assert_eq!(done, json!({ "removed": false }));
    // A refused incoming entry is not taken over (the engine asks again).
    let inc = json!({ "id": "dia-a", "text": "fern", "updatedAt": "2030-01-01T00:00:00.000Z" }).to_string();
    assert_eq!(act(&mut m, json!({ "entries": { "op": "incoming", "entry": inc } })).unwrap(), json!(false));
    // A refused want is not sent; a refused withdrawal keeps the want.
    assert_eq!(act(&mut m, json!({ "wants": { "op": "request", "missing": ["p8"] } })).unwrap(), Value::Null);
    assert_eq!(act(&mut m, json!({ "wants": { "op": "withdraw", "id": "p9" } })).unwrap(), json!(false));
    assert_eq!(act(&mut m, json!({ "wants": { "op": "drop", "ids": ["p9"] } })).unwrap(), json!([]));
    // A refused question change lies nowhere and is not announced.
    assert_eq!(act(&mut m, json!({ "questions": { "op": "enabled", "on": true } })).unwrap(), json!(false));

    assert_eq!(entries(), e0, "an entry moved while the store refused");
    assert_eq!(wants(), w0, "a want moved while the store refused");
    let list = load(&m).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 2, "an entry was lost");
    assert_eq!(list[0]["text"], json!("Erster"), "a refused change showed");

    // Room again: the delete goes through and names its media.
    store.full.store(false, Ordering::SeqCst);
    let done = act(&mut m, json!({ "entries": { "op": "delete", "id": "dia-a" } })).unwrap();
    assert_eq!(done, json!({ "removed": true, "media": ["p1"] }));
}

#[test]
fn unknown_members_and_parts_are_refused() {
    let mut m = model(Arc::new(MemoryStore::new()));
    for bad in [
        json!({ "entries": { "op": "save", "input": "{}", "newId": "x", "extra": 1 } }),
        json!({ "entries": { "op": "fly" } }),
        json!({ "nope": { "op": "save" } }),
        json!({ "entries": { "op": "delete" }, "wants": { "op": "drop", "ids": [] } }),
        json!({ "questions": { "op": "add", "text": 5 } }),
    ] {
        assert!(matches!(act(&mut m, bad.clone()), Err(CoreError::Format(_))), "{bad}");
    }
    assert!(matches!(ask(&m, json!({ "media": { "q": "accept", "media": null, "x": 1 } })), Err(CoreError::Format(_))));
}
