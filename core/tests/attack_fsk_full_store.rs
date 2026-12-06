//! The age level on a full store (3642bf; card 2 2.5.1b, P16/P1, measured as
//! 1409k/l): when the store refuses a write, the LOOSER level must never be
//! what stays. A refused tightening removes the record (no record is the
//! strictest state, level 0); a refused raise keeps the old, lower record. And
//! a refused write must open nothing on the way back (`get_committed`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// A store that refuses every write while `full` is set — and, like the web's
/// door, keeps the refused value on a shelf that `get` reads but
/// `get_committed` does not.
#[derive(Default)]
struct FullStore {
    inner: MemoryStore,
    shelf: MemoryStore,
    full: AtomicBool,
}

impl Store for FullStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        match self.shelf.get(key)? {
            Some(v) => Ok(Some(v)),
            None => self.inner.get(key),
        }
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) {
            self.shelf.put(key, value)?;
            return Err(StoreError::Backend("full".into()));
        }
        self.shelf.remove(key)?;
        self.inner.put(key, value)
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.shelf.remove(key)?;
        self.inner.remove(key)
    }
    fn members(&self, family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        self.inner.members(family)
    }
}

fn rig() -> (AppModel, Arc<FullStore>) {
    let store = Arc::new(FullStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_792_584_000_000) };
    (AppModel::new(cx), store)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::App, json!({ "fsk": a })).unwrap()
}

fn level(m: &AppModel) -> Value {
    m.query(Card::App, json!({ "fsk": { "q": "level" } })).unwrap()
}

#[test]
fn a_refused_tightening_leaves_no_looser_level() {
    let (mut m, store) = rig();
    act(&mut m, json!({ "op": "init" }));
    act(&mut m, json!({ "op": "guardian", "level": 6 }));
    assert_eq!(level(&m), json!(6));
    store.full.store(true, Ordering::SeqCst);
    // The child loses its guardian: back to 0 — and the store takes nothing.
    let done = act(&mut m, json!({ "op": "relock" }));
    assert_eq!(done["ret"], json!(true), "the relock holds");
    assert_eq!(done["levelChanged"], json!(true), "every purge runs");
    assert_eq!(store.get_committed(&keys::AREGOLAND_FSK).unwrap(), None, "the looser record is gone");
    assert_eq!(level(&m), json!(0));
    assert_eq!(m.query(Card::App, json!({ "fsk": { "q": "has", "feature": "contact:code-show" } })).unwrap(), json!(false));
}

#[test]
fn a_refused_raise_keeps_the_lower_level_and_opens_nothing() {
    let (mut m, store) = rig();
    act(&mut m, json!({ "op": "init" }));
    act(&mut m, json!({ "op": "self", "level": 12 })); // 6 is no own choice since 5022
    store.full.store(true, Ordering::SeqCst);
    let done = act(&mut m, json!({ "op": "self", "level": 18 }));
    assert_eq!(done["ret"], json!(false), "the raise did not land");
    // The refused 18 lies on the shelf — it opens nothing.
    assert!(store.get(&keys::AREGOLAND_FSK).unwrap().is_some_and(|b| String::from_utf8(b).unwrap().contains("18")));
    assert_eq!(level(&m), json!(12));
    assert_eq!(m.query(Card::App, json!({ "fsk": { "q": "has", "feature": "tile:discover" } })).unwrap(), json!(false));
}

/// The privacy consent (535h, 4476an): only a committed record of THIS
/// version counts — a refused write, a broken or an older record is none.
#[test]
fn only_a_kept_consent_to_this_version_counts() {
    let (mut m, store) = rig();
    let consent = |m: &AppModel| m.query(Card::App, json!({ "fsk": { "q": "consent" } })).unwrap();
    assert_eq!(consent(&m), json!(false));
    for bad in ["", "kaputt", "null", "[]", "\"2026-10\"", r#"{"version":"2025-01"}"#, r#"{"version":202610}"#, r#"{"acceptedAt":"2026-10-01"}"#] {
        store.put(&keys::AREGOLAND_PRIVACY_CONSENT, bad.as_bytes()).unwrap();
        assert_eq!(consent(&m), json!(false), "{bad}");
    }
    store.remove(&keys::AREGOLAND_PRIVACY_CONSENT).unwrap();
    store.full.store(true, Ordering::SeqCst);
    assert_eq!(act(&mut m, json!({ "op": "recordConsent" }))["ret"], json!(false));
    assert_eq!(consent(&m), json!(false), "a refused write is no consent");
    store.full.store(false, Ordering::SeqCst);
    assert_eq!(act(&mut m, json!({ "op": "recordConsent" }))["ret"], json!(true));
    assert_eq!(consent(&m), json!(true));
    let kept = String::from_utf8(store.get_committed(&keys::AREGOLAND_PRIVACY_CONSENT).unwrap().unwrap()).unwrap();
    let v: Value = serde_json::from_str(&kept).unwrap();
    assert_eq!(v["version"], json!("2026-10"));
    assert!(kept.starts_with("{\"version\""), "the web's member order: {kept}");
    assert!(v["acceptedAt"].as_str().unwrap().starts_with("2026-10-21T"), "{kept}");
}
