//! Attacks on the Nest send gate (3835m, CEO 3835g; card 0 `nestGate`, card
//! 10 10.29/10.36). A person who chose „Nur dieses Gerät" for Menschen or
//! Alltag keeps those changes on the device:
//!
//! * from the first second — the gate reads the stored map itself;
//! * when the stored map cannot be read (broken text, no object, the own entry
//!   broken, the store throwing), people and day are held back rather than
//!   passed (fail closed); the byte areas are not the gate's;
//! * another device's entry — even one that claims to be this device's, or a
//!   newer stamp — never changes this device's own choice.

use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const SELF: &str = "AC-SELF-0000-0000-0000-0000-0000";

fn model(store: Arc<dyn Store>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn suppressed(m: &AppModel, pot: &str) -> bool {
    m.query(Card::App, json!({ "nestGate": { "q": "suppressed", "pot": pot, "self": SELF } })).unwrap() == json!(true)
}

#[test]
fn an_unreadable_map_holds_people_and_day_back() {
    let broken = [
        "kaputt".to_string(),
        String::new(),
        "[1]".into(),
        "5".into(),
        "null".into(),
        format!("{{\"{SELF}\":5}}"),
        format!("{{\"{SELF}\":{{\"placements\":null}}}}"),
        format!("{{\"{SELF}\":{{\"placements\":[\"only-this\"]}}}}"),
    ];
    for raw in broken {
        let store = Arc::new(MemoryStore::default());
        store.put(&keys::AREGOLAND_NEST_PLACEMENTS, raw.as_bytes()).unwrap();
        let m = model(store);
        for pot in ["contact", "blocked", "chat_message", "person_removed", "cal_events"] {
            assert!(suppressed(&m, pot), "{pot} left the device with the stored map {raw:?}");
        }
        assert!(!suppressed(&m, "photos"), "a byte area was held by the gate ({raw:?})");
    }
}

/// A store whose read throws (the web's store door can).
struct Throwing;
impl Store for Throwing {
    fn get(&self, _: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Err(StoreError::Backend("the store threw".into()))
    }
    fn put(&self, _: &LocalKey, _: &[u8]) -> Result<(), StoreError> {
        Err(StoreError::Backend("the store threw".into()))
    }
    fn remove(&self, _: &LocalKey) -> Result<(), StoreError> {
        Ok(())
    }
    fn members(&self, _: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(Vec::new())
    }
}

#[test]
fn a_throwing_store_holds_people_and_day_back() {
    let m = model(Arc::new(Throwing));
    assert!(suppressed(&m, "contact"));
    assert!(suppressed(&m, "cal_x"));
    assert!(!suppressed(&m, "photos"));
}

#[test]
fn no_other_entry_changes_the_own_choice() {
    let store = Arc::new(MemoryStore::default());
    let mut m = model(store);
    let set = m.act(Card::Cloud, json!({ "nestPlacements": { "op": "setOwn", "self": SELF, "area": "people", "placement": "only-this", "at": "2026-10-21T12:00:00.000Z" } })).unwrap();
    assert_eq!(set, json!(true));
    assert!(suppressed(&m, "chat_message"));
    // An entry under this device's id, newer than the own one: refused.
    let forged: Value = json!({ "deviceId": SELF, "placements": { "people": "all" }, "updatedAt": "2030-01-01T00:00:00.000Z" });
    let took = m.act(Card::Cloud, json!({ "nestPlacements": { "op": "merge", "self": SELF, "record": forged.to_string() } })).unwrap();
    assert_eq!(took, json!(false), "another device's entry overwrote this device's choice");
    assert!(suppressed(&m, "chat_message"), "the chats left the device after a forged entry");
    // Forgetting this device's own entry from outside: refused.
    let gone = m.act(Card::Cloud, json!({ "nestPlacements": { "op": "forget", "self": SELF, "deviceId": SELF } })).unwrap();
    assert_eq!(gone, json!(false));
    assert!(suppressed(&m, "contact"));
}
