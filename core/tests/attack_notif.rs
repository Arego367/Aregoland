//! Notifications under attack (3642bh, card 0 part `notif`): what a
//! notification gives away and the guardian's quiet hours are permissions.
//!
//! * The chat preview tells Google sender and text (459h): only an FSK-18
//!   account may raise it. A stored „full" — left from an earlier 18, or
//!   written past the settings — shows nothing below 18, and a refused raise
//!   of the age level (on the web's shelf) opens nothing either.
//! * A refused save of the four records counts (3642bt): `attack_notif_refused.rs`.
//! * The guardian's quiet hours hold below 12 whatever the child's own say;
//!   from 12 there are none (987).
//! * The caller's own silencing (`muted`) beats any quiet mode handed in.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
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
fn a_stored_full_preview_shows_nothing_below_18() {
    let (mut m, store) = rig();
    fsk(&mut m, json!({ "op": "init" }));
    fsk(&mut m, json!({ "op": "self", "level": 16 }));
    store.put(&keys::AREGOLAND_NOTIF_CONTENT, FULL_PREVIEW.as_bytes()).unwrap();
    assert_eq!(ask(&m, json!({ "q": "previewOptIn" })), json!(false));
    assert_eq!(ask(&m, json!({ "q": "effectivePreview" })), json!("none"), "below 18 the preview is hard none");
    // The read face says the same.
    let read = m.read(Card::App).unwrap();
    assert_eq!(read["notif"]["effectivePreview"], json!("none"));
    assert_eq!(read["notif"]["previewOptIn"], json!(false));

    // A refused raise to 18 lies on the shelf — it opens nothing.
    store.full.store(true, Ordering::SeqCst);
    fsk(&mut m, json!({ "op": "self", "level": 18 }));
    assert_eq!(ask(&m, json!({ "q": "effectivePreview" })), json!("none"), "a refused raise opens no preview");

    // The raise that lands opens it (the gate is not simply shut).
    store.full.store(false, Ordering::SeqCst);
    fsk(&mut m, json!({ "op": "self", "level": 18 }));
    assert_eq!(ask(&m, json!({ "q": "effectivePreview" })), json!("full"));
}

#[test]
fn the_guardians_quiet_hours_hold_below_12() {
    let (mut m, store) = rig();
    fsk(&mut m, json!({ "op": "init" }));
    fsk(&mut m, json!({ "op": "guardian", "level": 6 }));
    act(&mut m, json!({ "op": "saveGuardianQuiet", "record": ALWAYS }));
    // The child's own quiet hours off — the guardian's still hold.
    act(&mut m, json!({ "op": "saveQuiet", "record": NONE }));
    assert_eq!(ask(&m, json!({ "q": "quietActive", "at": noon() })), json!(true));
    // From 12 there are none (987); the record stays.
    fsk(&mut m, json!({ "op": "guardian", "level": 12 }));
    assert_eq!(ask(&m, json!({ "q": "quietActive", "at": noon() })), json!(false));
    assert_eq!(ask(&m, json!({ "q": "guardianQuiet" })), json!(NONE));
    assert!(store.get_committed(&keys::AREGOLAND_QUIET_HOURS_GUARDIAN).unwrap().is_some(), "the stored record stays");
}

#[test]
fn muted_beats_any_quiet_mode_handed_in() {
    let (m, _store) = rig();
    for dnd in [json!(null), json!("normal"), json!("vibration"), json!("bogus")] {
        let d = ask(&m, json!({ "q": "gate", "category": "messages", "child": false, "muted": true, "dnd": dnd }));
        assert_eq!(d, json!({ "enabled": true, "dnd": "silent", "show": false, "sound": false, "vibrate": false }), "dnd {dnd}");
    }
    // A child's master push starts OFF: nothing shows — except a call (905x).
    let d = ask(&m, json!({ "q": "gate", "category": "messages", "child": true, "muted": false, "dnd": null }));
    assert_eq!(d["show"], json!(false));
    let d = ask(&m, json!({ "q": "gate", "category": "calls", "child": true, "muted": false, "dnd": null }));
    assert_eq!(d["show"], json!(true));
}
