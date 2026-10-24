//! Attacks on card 3's rules in the core (3642q): what the start page holds
//! that must not leak or be lost.
//!
//! * The identity blob holds the private key. An unreadable one is held, never
//!   replaced (2942: the boot once created a new account OVER it); the first
//!   held copy stays; a readable identity is never copied aside; a full store
//!   loses nothing.
//! * A stored start screen never opens past the gate (1057d, 2942j): not under
//!   an old name, not when it is no choice, not when the store refuses.
//! * The GPS place never leaves the device (3.15): not in the synced value,
//!   not replaced or removed by anything a sibling sends.
//! * Whatever comes across the border malformed is refused, never a panic.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

/// A store that refuses every write while `full` (removing still works), with
/// the web's shelf that `get` reads and `get_committed` does not.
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

fn act(m: &mut AppModel, part: &str, a: Value) -> Value {
    m.act(Card::Dashboard, json!({ part: a })).unwrap()
}

fn ask(m: &AppModel, part: &str, q: Value) -> Value {
    m.query(Card::Dashboard, json!({ part: q })).unwrap()
}

fn text(s: &FullStore, k: &LocalKey) -> Option<String> {
    s.inner.get(k).unwrap().map(|b| String::from_utf8(b).unwrap())
}

const KEY: &str = r#"{"deviceId":"abc","privateKeyJwk":{"d":"SECRET"}}"#;

#[test]
fn an_unreadable_identity_is_held_never_replaced() {
    let (mut m, s) = rig();
    s.inner.put(&keys::AREGOLAND_IDENTITY, b"{kaputt SECRET").unwrap();
    assert_eq!(act(&mut m, "boot", json!({ "op": "quarantine", "readable": false })), json!(true), "unreadable stops the boot");
    assert_eq!(text(&s, &keys::AREGOLAND_IDENTITY_QUARANTINE).as_deref(), Some("{kaputt SECRET"), "copied aside as it was");
    assert_eq!(text(&s, &keys::AREGOLAND_IDENTITY).as_deref(), Some("{kaputt SECRET"), "the original stays");
    // A later, different unreadable value does not replace the first copy.
    s.inner.put(&keys::AREGOLAND_IDENTITY, b"zweiter Wert").unwrap();
    assert_eq!(act(&mut m, "boot", json!({ "op": "quarantine", "readable": false })), json!(true));
    assert_eq!(text(&s, &keys::AREGOLAND_IDENTITY_QUARANTINE).as_deref(), Some("{kaputt SECRET"), "the first copy stays");
    assert_eq!(text(&s, &keys::AREGOLAND_IDENTITY).as_deref(), Some("zweiter Wert"));
}

#[test]
fn a_readable_identity_is_never_copied_aside() {
    let (mut m, s) = rig();
    s.inner.put(&keys::AREGOLAND_IDENTITY, KEY.as_bytes()).unwrap();
    assert_eq!(act(&mut m, "boot", json!({ "op": "quarantine", "readable": true })), json!(false));
    assert_eq!(text(&s, &keys::AREGOLAND_IDENTITY_QUARANTINE), None, "the key is not doubled");
    // No identity at all: nothing held, nothing written (creation may go on).
    s.inner.remove(&keys::AREGOLAND_IDENTITY).unwrap();
    assert_eq!(act(&mut m, "boot", json!({ "op": "quarantine", "readable": false })), json!(false));
    assert_eq!(text(&s, &keys::AREGOLAND_IDENTITY_QUARANTINE), None);
}

#[test]
fn a_full_store_loses_no_identity() {
    let (mut m, s) = rig();
    s.inner.put(&keys::AREGOLAND_IDENTITY, b"{kaputt SECRET").unwrap();
    s.full.store(true, Ordering::SeqCst);
    // The copy cannot land — the boot still stops, and the original is there.
    assert_eq!(act(&mut m, "boot", json!({ "op": "quarantine", "readable": false })), json!(true));
    assert_eq!(text(&s, &keys::AREGOLAND_IDENTITY).as_deref(), Some("{kaputt SECRET"));
}

#[test]
fn a_stored_start_screen_never_opens_past_the_gate() {
    let (mut m, s) = rig();
    let all = json!(["dashboard", "menschen", "calendar", "spaces", "discover", "world", "cloud"]);
    let without_discover = json!(["dashboard", "menschen", "calendar", "spaces", "world", "cloud"]);
    for stored in ["discover", "connect"] {
        s.inner.put(&keys::AREGOLAND_START_SCREEN, stored.as_bytes()).unwrap();
        assert_eq!(act(&mut m, "start", json!({ "op": "boot", "reachable": without_discover })), json!({ "screen": "dashboard", "chosen": false }), "{stored} behind the gate");
        assert_eq!(act(&mut m, "start", json!({ "op": "boot", "reachable": all })), json!({ "screen": "discover", "chosen": true }), "{stored} with the level");
    }
    // A screen that is no choice is never opened, whatever the caller claims.
    for stored in ["money", "kreis", "settings", "Dashboard", "constructor", "__proto__"] {
        s.inner.put(&keys::AREGOLAND_START_SCREEN, stored.as_bytes()).unwrap();
        let claimed = json!([stored, "money", "kreis", "settings"]);
        assert_eq!(act(&mut m, "start", json!({ "op": "boot", "reachable": claimed })), json!({ "screen": "dashboard", "chosen": false }), "{stored}");
        assert_eq!(text(&s, &keys::AREGOLAND_START_SCREEN).as_deref(), Some(stored), "{stored}: nothing written over it");
    }
    // A refused write of the renamed value changes nothing about the gate.
    s.inner.put(&keys::AREGOLAND_START_SCREEN, b"connect").unwrap();
    s.full.store(true, Ordering::SeqCst);
    assert_eq!(act(&mut m, "start", json!({ "op": "boot", "reachable": without_discover })), json!({ "screen": "dashboard", "chosen": false }));
}

fn gps_device(m: &mut AppModel) {
    act(m, "weather", json!({ "op": "add", "loc": r#"{"kind":"gps","name":"Zuhause genau","latitude":48.137154,"longitude":11.576124}"#, "suffix": "" }));
    act(m, "weather", json!({ "op": "add", "loc": r#"{"kind":"home","name":"Köln","latitude":50.9375,"longitude":6.9603}"#, "suffix": "" }));
}

fn locations(m: &AppModel) -> Value {
    serde_json::from_str(ask(m, "weather", json!({ "q": "locations" })).as_str().unwrap()).unwrap()
}

#[test]
fn the_gps_place_never_leaves_the_device() {
    let (mut m, _s) = rig();
    gps_device(&mut m);
    let list = locations(&m);
    let gps = list.as_array().unwrap().iter().find(|l| l["id"] == "gps").cloned().unwrap();
    assert_eq!((gps["latitude"].clone(), gps["longitude"].clone(), gps["name"].clone()), (json!(48.14), json!(11.58), json!("")), "coarse and nameless");
    let synced = ask(&m, "weather", json!({ "q": "syncValue" }));
    assert!(!synced.as_str().unwrap().contains("\"gps\""), "the synced value carries no GPS entry: {synced}");
    // A sibling's value with a GPS entry, a fake GPS id, a marker for the GPS
    // id and a kind/id mismatch: the local GPS entry stays as it was.
    let hostile = json!({
        "v": 2,
        "locations": [
            { "id": "gps", "kind": "gps", "name": "Fremd", "latitude": 1, "longitude": 1, "updatedAt": 9e15 },
            { "id": "gps", "kind": "manual", "name": "Fremd", "latitude": 1, "longitude": 1, "updatedAt": 9e15 },
            { "id": "x", "kind": "gps", "name": "Fremd", "latitude": 1, "longitude": 1, "updatedAt": 9e15 },
        ],
        "removed": [{ "id": "gps", "removedAt": 9e15 }],
    });
    act(&mut m, "weather", json!({ "op": "apply", "value": hostile.to_string() }));
    let after = locations(&m);
    let gps_after: Vec<&Value> = after.as_array().unwrap().iter().filter(|l| l["kind"] == "gps" || l["id"] == "gps").collect();
    assert_eq!(gps_after, vec![&gps], "the own GPS entry is untouched and alone");
    assert!(!ask(&m, "weather", json!({ "q": "syncValue" })).as_str().unwrap().contains("\"gps\""));
}

#[test]
fn malformed_input_is_refused_not_a_panic() {
    let (mut m, _s) = rig();
    for a in [
        json!({ "weather": { "op": "add", "loc": "{kaputt", "suffix": "" } }),
        json!({ "weather": { "op": "add", "loc": "[1]", "suffix": "" } }),
        json!({ "weather": { "op": "apply", "value": "nicht json" } }),
        json!({ "weather": { "op": "gpsName", "entry": "kaputt", "name": "\"x\"" } }),
        json!({ "weather": { "op": "nope" } }),
        json!({ "tiles": { "op": "save", "device": "d", "prefs": "x", "extra": 1 } }),
        json!({ "tiles": {}, "start": {} }),
        json!({ "boot": { "op": "quarantine" } }),
    ] {
        let r = m.act(Card::Dashboard, a.clone());
        assert!(matches!(r, Err(CoreError::Format(_))), "{a}: {r:?}");
    }
    for q in [
        json!({ "weather": { "q": "merge", "local": "{}", "incoming": "{}" } }),
        json!({ "weather": { "q": "merge", "local": r#"{"locations":[null],"removed":[]}"#, "incoming": r#"{"locations":[],"removed":[]}"# } }),
        json!({ "weather": { "q": "upcoming", "snap": "{}", "count": 3 } }),
        json!({ "weather": { "q": "upcoming", "snap": r#"{"hourly":{"time":["2099-01-01T00:00"]}}"#, "count": 3 } }),
        json!({ "tiles": { "q": "label", "label": "{" } }),
    ] {
        let r = m.query(Card::Dashboard, q.clone());
        assert!(matches!(r, Err(CoreError::Format(_))), "{q}: {r:?}");
    }
}
