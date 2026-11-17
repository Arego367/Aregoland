//! Attacks on the restore part (4457b): what the restore question must hold
//! whatever the store, a sibling's filter or the person's taps do.
//!
//! * A choice the store refuses never leaves the phase on `chosen` — with the
//!   phase there and no choice, no filter would hold anything back and every
//!   unticked row would come back (1409f, P16).
//! * The basics come whatever a filter names — also from a sibling that sends
//!   them as unticked, with a bound in the far future.
//! * The way back only widens: a narrower period keeps the wider bound, and
//!   no floor is created where there was none (2786f).
//! * Only the answer carrying the fetch stamp ends the fetch (2780).
//! * The offers stay at twelve, one per device, the newest kept.
//! * A question or action with a member it does not know is refused.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{MemoryStore, Store, StoreError};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const T: f64 = 1_794_000_000_000.0;
const DAY: f64 = 86_400_000.0;

#[derive(Default)]
struct WebStore {
    inner: MemoryStore,
    shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    refuse: Mutex<Vec<String>>,
    full: AtomicBool,
}

impl Store for WebStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        match self.shelf.lock().unwrap().get(key.name()) {
            Some(v) => Ok(Some(v.clone())),
            None => self.inner.get(key),
        }
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        self.inner.get(key)
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if self.full.load(Ordering::SeqCst) || self.refuse.lock().unwrap().iter().any(|k| k == key.name()) {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("full".into()));
        }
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
    store: Arc<WebStore>,
}

fn rig() -> Rig {
    let store = Arc::new(WebStore::default());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(T as i64) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn q(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "restore": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "restore": a })).unwrap()["ret"].clone()
    }
    fn committed(&self, k: &str) -> Option<String> {
        self.store.inner.get(&LocalKey::known(k).unwrap()).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
    fn put(&self, k: &str, v: &str) {
        self.store.inner.put(&LocalKey::known(k).unwrap(), v.as_bytes()).unwrap();
    }
    fn drops(&self, filter: &Value, pot: &str, at: f64, kind: &str) -> bool {
        self.q(json!({ "q": "drops", "filter": filter.to_string(), "pot": pot, "at": at, "kind": kind })) == json!(true)
    }
}

#[test]
fn a_refused_choice_never_leaves_the_phase_on_chosen() {
    for refused in ["aregoland_restore_choice", "aregoland_restore_floor"] {
        let mut r = rig();
        r.act(json!({ "op": "begin" }));
        r.store.refuse.lock().unwrap().push(refused.to_string());
        let saved = r.act(json!({ "op": "save", "groups": ["calendar"], "days": 7, "now": T }));
        assert_eq!(saved, json!(false), "{refused}: the save says it did not lie");
        assert_eq!(r.committed("aregoland_restore_phase").as_deref(), Some("pending"), "{refused}: the phase stays pending");
        assert_eq!(r.q(json!({ "q": "open" })), json!(true), "{refused}: the question still stands");
        assert_eq!(r.q(json!({ "q": "request" })), Value::Null, "{refused}: nothing is fetched");
    }
}

#[test]
fn the_basics_come_whatever_a_filter_names() {
    let r = rig();
    let all: Vec<&str> = ["basics", "people", "chats", "calendar", "tasks", "diary", "passwords", "money", "cloud", "world", "circles", "other"].to_vec();
    let filter = json!({ "unticked": all, "untickedBeforeMs": 9e15, "minChangedAtMs": 9e15, "minChangedAtByGroup": { "basics": 9e15 } });
    for pot in ["account_device", "account_key", "own_house", "own_identities", "unlock_secret", "setting_theme", "removed_device", "delivery_order"] {
        for kind in ["full", "delta", "change"] {
            assert!(!r.drops(&filter, pot, T, kind), "{pot}/{kind} is a basic and comes");
        }
    }
    assert!(r.drops(&filter, "chat_message", T, "change"), "an unticked row stays out (the attack's control)");
    assert_eq!(r.q(json!({ "q": "holds", "pot": "account_key" })), json!(false));
}

#[test]
fn the_way_back_only_widens() {
    let mut r = rig();
    r.put("aregoland_restore_phase", "done");
    r.put("aregoland_restore_choice", &json!({ "groups": ["chats"], "days": 30, "minUpdatedAtMs": T - 30.0 * DAY, "decidedAt": "2026-11-01T00:00:00.000Z" }).to_string());
    // No floor: chats came whole.
    let ok = r.act(json!({ "op": "widen", "groups": ["chats"], "days": 7, "now": T, "ask": "A1" }));
    assert_eq!(ok, json!(true));
    let choice: Value = serde_json::from_str(&r.committed("aregoland_restore_choice").unwrap()).unwrap();
    assert_eq!(choice["widened"]["chats"]["minUpdatedAtMs"].as_f64(), Some(T - 30.0 * DAY), "a narrower period keeps the wider bound");
    assert_eq!(r.committed("aregoland_restore_floor"), None, "no floor is created where there was none");
    let ok = r.act(json!({ "op": "widen", "groups": ["chats"], "days": 365, "now": T, "ask": "A2" }));
    assert_eq!(ok, json!(true));
    let choice: Value = serde_json::from_str(&r.committed("aregoland_restore_choice").unwrap()).unwrap();
    assert_eq!(choice["widened"]["chats"]["minUpdatedAtMs"].as_f64(), Some(T - 365.0 * DAY), "a wider period widens");
    assert_eq!(choice["groups"], json!(["chats"]), "nothing is unticked, nothing new ticked");
}

#[test]
fn only_the_stamped_answer_ends_the_fetch() {
    let mut r = rig();
    r.put("aregoland_restore_phase", "done");
    r.put("aregoland_restore_choice", &json!({ "groups": [], "days": null, "minUpdatedAtMs": null, "decidedAt": "2026-11-01T00:00:00.000Z" }).to_string());
    r.act(json!({ "op": "widen", "groups": ["people"], "days": null, "now": T, "ask": "STAMP" }));
    assert_eq!(r.q(json!({ "q": "fetchPending" })), json!(true));
    for answers in [json!(null), json!("OLD"), json!(""), json!(7)] {
        assert_eq!(r.q(json!({ "q": "endsFetch", "answers": answers, "full": true })), json!(false), "{answers} ends nothing");
    }
    assert_eq!(r.q(json!({ "q": "endsFetch", "answers": "STAMP", "full": false })), json!(true));
    let req: Value = serde_json::from_str(r.q(json!({ "q": "request" })).as_str().unwrap()).unwrap();
    assert_eq!(req["ask"], json!("STAMP"), "the request carries the stamp");
}

#[test]
fn the_offers_stay_at_twelve_one_per_device() {
    let mut r = rig();
    for i in 0..40 {
        let offer = json!({ "deviceId": format!("D{}", i % 20), "deviceName": "x", "pots": { "task": { "n": i, "bytes": 1 } }, "at": i });
        r.act(json!({ "op": "noteOffer", "offer": offer.to_string() }));
    }
    let list: Vec<Value> = serde_json::from_str(r.q(json!({ "q": "offers" })).as_str().unwrap()).unwrap();
    assert_eq!(list.len(), 12);
    let mut ids: Vec<&str> = list.iter().map(|o| o["deviceId"].as_str().unwrap()).collect();
    assert_eq!(list.last().unwrap()["at"], json!(39), "the newest is kept");
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 12, "one per device");
}

#[test]
fn unknown_members_are_refused() {
    let mut r = rig();
    assert!(r.m.query(Card::Account, json!({ "restore": { "q": "phase", "x": 1 } })).is_err());
    assert!(r.m.query(Card::Account, json!({ "restore": { "q": "nope" } })).is_err());
    assert!(r.m.act(Card::Account, json!({ "restore": { "op": "begin", "groups": [] } })).is_err());
    assert!(r.m.act(Card::Account, json!({ "restore": { "op": "save", "groups": [1], "days": null, "now": T } })).is_err());
    let _ = r.store.full.load(Ordering::SeqCst);
}
