//! 4351b — a guardian's held packages for his child travel to his own devices
//! (pot `guardian_delivery_pending`). What a sister device hands in (`adopt`)
//! must not bend the outbox: an older package never replaces a newer one of
//! the same child and key, the same package only takes a refusal mark, a copy
//! without its members is refused, and a sister's end (`forget`) removes only
//! exactly that package.
//!
//! Mutant: tests/mutants/core/tests/attack_account_guardian_outbox_sister.rs.patch
//! (an older package replaces the newer one) — `an_older_package_never_replaces_a_newer_one` goes red.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_793_455_200_000) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianOutbox": a })).unwrap()["answer"].clone()
    }
    fn items(&self) -> Vec<Value> {
        let t = self.m.query(Card::Account, json!({ "guardianOutbox": { "q": "items" } })).unwrap();
        serde_json::from_str(t.as_str().unwrap()).unwrap()
    }
    fn adopt(&mut self, e: &Value) -> bool {
        self.act(json!({ "op": "adopt", "entry": e.to_string() }))["taken"] == json!(true)
    }
    fn raw(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

fn package(at: f64) -> Value {
    json!({ "childId": "kid1", "key": "setting:sprache", "message": { "type": "child_settings_update", "kategorie": "sprache", "parent_id": "pa1", "signature": "sig" }, "createdAt": at })
}

#[test]
fn a_copy_without_its_members_is_refused() {
    let mut r = rig();
    for bad in [
        json!({ "key": "k", "message": {}, "createdAt": 5.0 }),
        json!({ "childId": "", "key": "k", "message": {}, "createdAt": 5.0 }),
        json!({ "childId": "kid1", "key": "k", "message": "text", "createdAt": 5.0 }),
        json!({ "childId": "kid1", "key": "k", "message": {}, "createdAt": "5" }),
        json!({ "childId": "kid1", "key": "k", "message": {} }),
    ] {
        assert!(!r.adopt(&bad), "{bad}");
    }
    assert_eq!(r.raw(), None, "nothing written");
}

#[test]
fn an_older_package_never_replaces_a_newer_one() {
    let mut r = rig();
    assert!(r.adopt(&package(20.0)));
    assert!(!r.adopt(&package(10.0)), "older");
    assert!(!r.adopt(&package(20.0)), "the same again");
    assert_eq!(r.items()[0]["createdAt"].as_f64(), Some(20.0));
    assert!(r.adopt(&package(30.0)), "newer");
    let items = r.items();
    assert_eq!(items.len(), 1, "one package per child and key");
    assert_eq!(items[0]["createdAt"].as_f64(), Some(30.0));
}

#[test]
fn the_same_package_takes_only_a_refusal() {
    let mut r = rig();
    assert!(r.adopt(&package(20.0)));
    let mut refused = package(20.0);
    refused["refusedAt"] = json!(25.0);
    assert!(r.adopt(&refused), "a sister learned the child's refusal");
    assert_eq!(r.items()[0]["refusedAt"].as_f64(), Some(25.0));
    assert!(!r.adopt(&package(20.0)), "a copy without the mark takes it not away");
    assert_eq!(r.items()[0]["refusedAt"].as_f64(), Some(25.0));
}

#[test]
fn a_sisters_end_removes_only_that_package() {
    let mut r = rig();
    assert!(r.adopt(&package(30.0)));
    assert_eq!(r.act(json!({ "op": "forget", "child": "kid1", "key": "setting:sprache", "createdAt": 20.0 }))["taken"], json!(false), "an older package's end");
    assert_eq!(r.items().len(), 1);
    assert_eq!(r.act(json!({ "op": "forget", "child": "kid1", "key": "setting:sprache", "createdAt": 30.0 }))["taken"], json!(true));
    assert!(r.items().is_empty());
}
