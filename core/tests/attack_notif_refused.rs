//! A refused save under attack (3642bt item 4, card 0.134.4): the switches,
//! what a notification shows and the quiet hours, own and guardian-set, treat
//! a save the store refused the same way — the shelf caught it, so it takes
//! effect, and the settings page says the store is full.
//!
//! * A refused „caller name off" or „preview none" never leaves the old,
//!   looser text on the lock screen (it would go to Google, 459h).
//! * Refused own quiet hours hold, and reach the background paths.
//! * The guardian's quiet hours: a refused set holds, a refused lift is the
//!   guardian's delivered decision and counts; the child's own record lifts
//!   nothing, and a refused raise to 12 lifts nothing either — the age level is
//!   a permission and stays read past the shelf.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// Refuses every write while `full` is set and keeps the refused value on a
/// shelf `get` reads and `get_committed` does not (the web's door).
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

fn fsk(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::App, json!({ "fsk": a })).unwrap()
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::App, json!({ "notif": a })).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::App, json!({ "notif": q })).unwrap()
}

const FULL_PREVIEW: &str = r#"{"caller_name":true,"chat_preview":"full"}"#;
/// Every day, all day.
const ALWAYS: &str = r#"{"enabled":true,"windows":[{"id":"g","label":"Schlaf","start":"00:00","end":"23:59","days":[0,1,2,3,4,5,6]}]}"#;
const NONE: &str = r#"{"enabled":false,"windows":[]}"#;
/// Monday, noon (local, as the platform reads it).
fn noon() -> Value {
    json!({ "day": 1, "minute": 720 })
}

#[test]
fn a_refused_lowering_of_what_shows_takes_effect() {
    let (mut m, store) = rig();
    fsk(&mut m, json!({ "op": "init" }));
    fsk(&mut m, json!({ "op": "self", "level": 18 }));
    act(&mut m, json!({ "op": "saveContent", "record": FULL_PREVIEW }));
    assert_eq!(ask(&m, json!({ "q": "effectivePreview" })), json!("full"));
    // The person takes the caller name and the preview back; the store refuses.
    store.full.store(true, Ordering::SeqCst);
    assert_eq!(act(&mut m, json!({ "op": "saveContent", "record": r#"{"caller_name":false,"chat_preview":"none"}"# })), json!(false), "the store refused");
    assert_eq!(ask(&m, json!({ "q": "effectivePreview" })), json!("none"), "no preview reaches Google after the refused lowering");
    assert_eq!(ask(&m, json!({ "q": "callerName" })), json!(false), "nor the caller name");
    let read = m.read(Card::App).unwrap();
    assert_eq!(read["notif"]["effectivePreview"], json!("none"), "the read face says the same");
    // And a refused raise counts the same way — the rule is one, both ways.
    assert_eq!(act(&mut m, json!({ "op": "saveContent", "record": FULL_PREVIEW })), json!(false));
    assert_eq!(ask(&m, json!({ "q": "effectivePreview" })), json!("full"));
}

#[test]
fn refused_own_quiet_hours_hold() {
    let (mut m, store) = rig();
    fsk(&mut m, json!({ "op": "init" }));
    act(&mut m, json!({ "op": "saveQuiet", "record": NONE }));
    store.full.store(true, Ordering::SeqCst);
    assert_eq!(act(&mut m, json!({ "op": "saveQuiet", "record": ALWAYS })), json!(false), "the store refused");
    assert_eq!(ask(&m, json!({ "q": "quietActive", "at": noon() })), json!(true), "the refused quiet hours hold");
    assert_eq!(ask(&m, json!({ "q": "armed" })), json!(r#"[{"start":"00:00","end":"23:59","days":[0,1,2,3,4,5,6]}]"#), "the background paths get them too");
}

#[test]
fn the_guardians_refused_quiet_hours_count_and_the_level_does_not() {
    let (mut m, store) = rig();
    fsk(&mut m, json!({ "op": "init" }));
    fsk(&mut m, json!({ "op": "guardian", "level": 6 }));
    // A refused set from the guardian's channel holds.
    store.full.store(true, Ordering::SeqCst);
    assert_eq!(act(&mut m, json!({ "op": "saveGuardianQuiet", "record": ALWAYS })), json!(false), "the store refused");
    assert_eq!(ask(&m, json!({ "q": "quietActive", "at": noon() })), json!(true), "the refused set holds");
    // The child's own record cannot lift them, refused or not.
    assert_eq!(act(&mut m, json!({ "op": "saveQuiet", "record": NONE })), json!(false));
    assert_eq!(ask(&m, json!({ "q": "quietActive", "at": noon() })), json!(true), "the guardian's still hold");
    // A refused raise to 12 lies on the shelf — the level is read past it, so
    // the guardian's quiet hours keep holding.
    fsk(&mut m, json!({ "op": "guardian", "level": 12 }));
    assert_eq!(ask(&m, json!({ "q": "quietActive", "at": noon() })), json!(true), "a refused age raise lifts nothing");
    // The guardian's own lift counts even when refused (3642bt): it is the
    // guardian's decision, delivered.
    assert_eq!(act(&mut m, json!({ "op": "saveGuardianQuiet", "record": NONE })), json!(false));
    assert_eq!(ask(&m, json!({ "q": "quietActive", "at": noon() })), json!(false), "the refused lift counts");
    assert_eq!(ask(&m, json!({ "q": "armed" })), json!("[]"));
}
