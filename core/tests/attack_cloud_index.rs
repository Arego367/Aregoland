//! Attacks on the cloud index of card 10 (3642): the pots hold the person's
//! file names, folder tree and the provider account references (with the
//! PKCE tokens in `config`), and what a sibling device sends decides what
//! this device keeps. Each test names the attack and what must hold.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{families, keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::transport::sync::tombstones::Tombstones;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T0: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z
const SECRET: &str = "ya29.SECRET-ACCESS-TOKEN";

#[derive(Default)]
struct Browser {
    inner: MemoryStore,
    full: AtomicBool,
    shelf: Mutex<HashMap<String, Vec<u8>>>,
}

impl Store for Browser {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        self.inner.get(key)
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("QuotaExceededError".into()));
        }
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.lock().unwrap().remove(key.name());
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

struct Rig {
    m: AppModel,
    store: Arc<Browser>,
    clock: Arc<AtomicI64>,
}

fn rig() -> Rig {
    let store = Arc::new(Browser::default());
    let clock = Arc::new(AtomicI64::new(T0));
    let c = clock.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || c.load(Ordering::SeqCst)) };
    Rig { m: AppModel::new(cx), store, clock }
}

fn iso(ms: i64) -> String {
    aregoland_core::transport::sync::json::iso(ms)
}

impl Rig {
    fn save(&mut self, kind: &str, record: Value) -> Result<Value, CoreError> {
        self.m.act(Card::Cloud, json!({ "index": { "op": "save", "kind": kind, "record": record.to_string() } }))
    }
    fn saved(&mut self, kind: &str, record: Value) -> bool {
        self.save(kind, record).unwrap()["ret"].as_bool().unwrap()
    }
    fn remove(&mut self, kind: &str, id: &str) -> Value {
        self.m.act(Card::Cloud, json!({ "index": { "op": "remove", "kind": kind, "id": id } })).unwrap()
    }
    /// `removeAndBroadcastRecord`: the removal, then the sync engine's note.
    fn remove_everywhere(&mut self, kind: &str, pot: &str, id: &str) {
        self.remove(kind, id);
        let now = self.clock.load(Ordering::SeqCst);
        Tombstones::new(self.store.clone()).mark(pot, id, now as f64, now).unwrap();
    }
    fn records(&self, kind: &str) -> Vec<Value> {
        let t = self.m.query(Card::Cloud, json!({ "index": { "q": "records", "kind": kind } })).unwrap();
        serde_json::from_str(t.as_str().unwrap()).unwrap()
    }
    fn raw(&self, key: &LocalKey) -> Option<String> {
        self.store.inner.get(key).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn at(&self, ms: i64) {
        self.clock.store(ms, Ordering::SeqCst);
    }
}

fn folder(id: &str, at: i64, name: &str) -> Value {
    json!({ "id": id, "updatedAt": iso(at), "parentFolderId": null, "name": name, "storageProvider": "s3", "storageConfig": null, "createdAt": T0 })
}

/// A sibling that still holds a purged folder, file or version can never
/// bring it back — not with a newer stamp, not with one years ahead, not with
/// another spelling of the same time.
#[test]
fn a_purged_record_never_comes_back() {
    for (kind, pot) in [("folder", "cloudidx_folder"), ("file", "cloudidx_file"), ("fileVersion", "cloudidx_version")] {
        let mut r = rig();
        assert!(r.saved(kind, folder("x-1", T0, "Steuer 2025")));
        r.at(T0 + 60_000);
        r.remove_everywhere(kind, pot, "x-1");
        assert!(r.records(kind).is_empty());
        for at in [T0 + 120_000, T0 + 10 * 365 * 86_400_000] {
            r.at(at);
            assert!(!r.saved(kind, folder("x-1", at, "zurück")), "{kind}: a newer edit revived a purged record");
        }
        assert!(!r.saved(kind, json!({ "id": "x-1", "updatedAt": "2099-01-01T00:00:00+14:00", "name": "zurück" })));
        assert!(r.records(kind).is_empty(), "{kind}: the purged record is back");
    }
}

/// Re-made kinds (tags) keep last-write-wins, but a state not newer than its
/// deletion (equal, older, unstamped, unreadable stamp) stays out.
#[test]
fn a_deleted_tag_returns_only_newer() {
    let mut r = rig();
    let tag = |at: Value| json!({ "id": "f:urlaub", "updatedAt": at, "fileId": "f", "tag": "urlaub" });
    assert!(r.saved("fileTag", tag(json!(iso(T0)))));
    r.at(T0 + 60_000);
    r.remove_everywhere("fileTag", "cloudidx_tag", "f:urlaub");
    for stale in [json!(iso(T0 + 60_000)), json!(iso(T0)), Value::Null, json!(""), json!("gestern"), json!(T0 + 120_000)] {
        assert!(!r.saved("fileTag", tag(stale.clone())), "stale tag {stale} revived");
    }
    assert!(r.records("fileTag").is_empty());
    assert!(r.saved("fileTag", tag(json!(iso(T0 + 61_000)))));
    assert_eq!(r.records("fileTag").len(), 1);
}

/// An incoming record only ever replaces the record with ITS id: odd ids
/// (`__proto__`, `constructor`, a number beside its text) neither reach
/// another record nor break the pot.
#[test]
fn a_record_reaches_only_its_own_id() {
    let mut r = rig();
    assert!(r.saved("folder", folder("a", T0, "A")));
    assert!(r.saved("folder", json!({ "id": 5, "updatedAt": iso(T0), "name": "Zahl" })));
    assert!(r.saved("folder", json!({ "id": "5", "updatedAt": iso(T0), "name": "Text" })));
    for odd in ["__proto__", "constructor", "toString", ""] {
        assert!(r.saved("folder", json!({ "id": odd, "updatedAt": iso(T0 + 1000), "name": odd })));
    }
    let all = r.records("folder");
    assert_eq!(all.len(), 7);
    assert_eq!(all[0]["name"], "A");
    // A newer copy of "5" (text) leaves the number 5 alone.
    assert!(r.saved("folder", json!({ "id": "5", "updatedAt": iso(T0 + 2000), "name": "Text neu" })));
    let all = r.records("folder");
    assert_eq!(all[1]["name"], "Zahl");
    assert_eq!(all[2]["name"], "Text neu");
    // A removal of an id that is not there changes nothing.
    let before = r.raw(&keys::AREGOLAND_CLOUD_INDEX_FOLDERS);
    assert_eq!(r.remove("folder", "gibt-es-nicht")["ret"], false);
    assert_eq!(r.raw(&keys::AREGOLAND_CLOUD_INDEX_FOLDERS), before);
}

/// A store that refuses: nothing reports „applied", no event goes out, the
/// deletion note stays (only a write that landed clears it), the committed
/// bytes are untouched.
#[test]
fn a_refusing_store_books_nothing() {
    let mut r = rig();
    assert!(r.saved("fileTag", json!({ "id": "t", "updatedAt": iso(T0), "fileId": "f", "tag": "t" })));
    r.at(T0 + 1000);
    r.remove_everywhere("fileTag", "cloudidx_tag", "t");
    let tags = r.raw(&keys::AREGOLAND_CLOUD_INDEX_TAGS);
    let notes = r.raw(&keys::AREGOLAND_SYNC_TOMBSTONES);
    r.store.full.store(true, Ordering::SeqCst);
    let done = r.save("fileTag", json!({ "id": "t", "updatedAt": iso(T0 + 5000), "fileId": "f", "tag": "t" })).unwrap();
    assert_eq!(done, json!({ "ret": false, "events": [] }));
    let done = r.save("folder", folder("neu", T0, "Neu")).unwrap();
    assert_eq!(done, json!({ "ret": false, "events": [] }));
    r.store.full.store(false, Ordering::SeqCst);
    r.store.shelf.lock().unwrap().clear();
    assert_eq!(r.raw(&keys::AREGOLAND_CLOUD_INDEX_TAGS), tags);
    assert_eq!(r.raw(&keys::AREGOLAND_SYNC_TOMBSTONES), notes);
    assert!(r.raw(&keys::AREGOLAND_CLOUD_INDEX_FOLDERS).is_none());
}

/// Garbage at the border is refused and writes nothing: unknown kinds,
/// parts, ops and members, a record that is no JSON, one nested beyond the
/// parser's depth, a stamped save without its record.
#[test]
fn garbage_is_refused_and_writes_nothing() {
    let mut r = rig();
    assert!(r.saved("settings", json!({ "id": "default", "updatedAt": iso(T0), "defaultRetentionMode": "all", "defaultRetentionValue": null })));
    let before = r.raw(&keys::AREGOLAND_CLOUD_INDEX_SETTINGS);
    let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
    let bad = [
        json!({ "index": { "op": "save", "kind": "nope", "record": "{}" } }),
        json!({ "index": { "op": "save", "kind": "settings", "record": "{kaputt" } }),
        json!({ "index": { "op": "save", "kind": "settings", "record": deep } }),
        json!({ "index": { "op": "save", "kind": "settings", "record": "{}", "extra": 1 } }),
        json!({ "index": { "op": "save", "kind": "settings" } }),
        json!({ "index": { "op": "saveStamped", "kind": "settings" } }),
        json!({ "index": { "op": "drop", "kind": "settings" } }),
        json!({ "index": { "op": "save", "kind": 7, "record": "{}" } }),
        json!({ "index": { "op": "save", "kind": "settings", "record": "null" } }),
        json!({ "store": { "op": "save" } }),
        json!({ "index": { "op": "remove", "kind": "settings", "id": "default" }, "folderMode": {} }),
        json!({ "folderMode": { "op": "save", "folderId": "f", "mode": "list", "x": 1 } }),
        json!("index"),
    ];
    for a in bad {
        assert!(r.m.act(Card::Cloud, a.clone()).is_err(), "taken: {a}");
    }
    assert_eq!(r.raw(&keys::AREGOLAND_CLOUD_INDEX_SETTINGS), before);
    assert!(r.store.inner.members(&families::AREGOLAND_CLOUD_FOLDERMODE_V1_).unwrap().is_empty());
}

/// No answer and no error text carries a provider token or a file name: the
/// errors name the rule or the method, never a record's content, and the
/// folder-mode reader gives back only one of its three modes.
#[test]
fn nothing_secret_in_answers() {
    let mut r = rig();
    let account = json!({ "id": "account:1", "updatedAt": iso(T0), "provider": "gdrive", "config": { "pkce": true, "access_token": SECRET, "refresh_token": SECRET } });
    assert!(r.saved("providerAccountRef", account));
    // Broken stored shapes around the secret: the TypeErrors say nothing of it.
    let pots = [&keys::AREGOLAND_CLOUD_INDEX_FOLDERS, &keys::AREGOLAND_CLOUD_INDEX_FILES];
    r.store.inner.put(pots[0], format!(r#"{{"leak":"{SECRET}"}}"#).as_bytes()).unwrap();
    r.store.inner.put(pots[1], format!(r#"[null,{{"id":"{SECRET}"}}]"#).as_bytes()).unwrap();
    let mut texts: Vec<String> = Vec::new();
    for kind in ["folder", "file"] {
        for q in [json!({ "q": "record", "kind": kind, "id": "x" })] {
            match r.m.query(Card::Cloud, json!({ "index": q })) {
                Ok(v) => texts.push(v.to_string()),
                Err(e) => texts.push(e.to_string()),
            }
        }
        match r.save(kind, json!({ "id": "y", "updatedAt": iso(T0) })) {
            Ok(v) => texts.push(v.to_string()),
            Err(e) => texts.push(e.to_string()),
        }
    }
    for a in [
        json!({ "index": { "op": "save", "kind": "nope", "record": format!(r#"{{"t":"{SECRET}"}}"#) } }),
        json!({ "index": { "op": "save", "kind": "providerAccountRef", "record": format!(r#"{{"t":"{SECRET}""#) } }),
        json!({ "index": { "op": format!("op-{}", "x"), "kind": "providerAccountRef", "record": SECRET } }),
        json!({ "index": { "op": "save", "kind": "providerAccountRef", "record": "{}", "token": SECRET } }),
    ] {
        texts.push(r.m.act(Card::Cloud, a).unwrap_err().to_string());
    }
    // A stamp answers only the time; a save answers only true/false and event names.
    texts.push(r.m.query(Card::Cloud, json!({ "index": { "q": "stamp" } })).unwrap().to_string());
    texts.push(r.save("providerAccountRef", json!({ "id": "account:1", "updatedAt": iso(T0 + 1), "config": { "access_token": SECRET } })).unwrap().to_string());
    // The view mode of a folder never echoes a foreign stored text.
    r.store.inner.put(&families::AREGOLAND_CLOUD_FOLDERMODE_V1_.key("f"), SECRET.as_bytes()).unwrap();
    texts.push(r.m.query(Card::Cloud, json!({ "folderMode": { "q": "load", "folderId": "f" } })).unwrap().to_string());
    texts.push(r.m.query(Card::Cloud, json!({ "folderMode": { "q": "resolve", "folderId": "f", "mimes": ["image/png"] } })).unwrap().to_string());
    assert_eq!(texts.len(), 12);
    for t in &texts {
        assert!(!t.contains("SECRET"), "an answer carries the secret: {t}");
    }
    assert_eq!(texts[texts.len() - 2], "null");
    assert_eq!(texts[texts.len() - 1], "\"gallery\"");
}
