//! 4351a — a child's queue for its guardians travels to the child's own
//! devices (pot `guardian_relay_pending`). What a sister device hands in
//! (`adopt`) must not bend the queue: a copy whose key does not match its
//! payload is refused (it could replace another thing), an older state never
//! replaces a newer one, the merge adds receipts and takes none away, and a
//! sister's end (`forget`) removes only that state.
//!
//! Mutant: tests/mutants/core/tests/attack_account_guardian_relay_sister.rs.patch
//! (the key check let go) — `a_forged_key_is_refused` goes red.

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

const SHELF: f64 = 512.0 * 1024.0;

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "guardianRelay": q })).unwrap()
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "guardianRelay": a })).unwrap()
    }
    fn items(&self) -> Vec<Value> {
        serde_json::from_str(self.ask(json!({ "q": "items" })).as_str().unwrap()).unwrap()
    }
    fn adopt(&mut self, entry: &Value) -> bool {
        self.act(json!({ "op": "adopt", "entry": entry.to_string(), "shelfMax": SHELF }))["taken"] == json!(true)
    }
    fn raw(&self) -> Option<String> {
        self.store.get(&keys::AREGOLAND_PENDING_GUARDIAN_RELAYS).unwrap().map(|b| String::from_utf8(b).unwrap())
    }
}

/// A report as a sister device holds it.
fn entry(r: &Rig, relay: &str, at: f64, delivered: &[&str]) -> Value {
    let payload = json!({ "t": "space_join_request", "space_id": "s1" });
    let key = r.ask(json!({ "q": "key", "payload": payload }));
    json!({ "key": key, "payload": payload, "createdAt": at, "relayId": relay, "deliveredTo": delivered })
}

#[test]
fn a_forged_key_is_refused() {
    let mut r = rig();
    let mut e = entry(&r, "r1", 10.0, &[]);
    e["key"] = json!("contact_scan_request:someone-else");
    assert!(!r.adopt(&e), "a key that does not match the payload");
    assert_eq!(r.raw(), None, "nothing written");
    let mut e = entry(&r, "r1", 10.0, &[]);
    e["payload"] = json!("not an object");
    assert!(!r.adopt(&e), "a payload that is no object");
    let mut e = entry(&r, "", 10.0, &[]);
    e["relayId"] = json!("");
    assert!(!r.adopt(&e), "no relay id");
    let mut e = entry(&r, "r1", 10.0, &[]);
    e["sealed"] = json!(["a", "b"]);
    e["sealedFor"] = json!(["g1"]);
    assert!(!r.adopt(&e), "envelopes and their devices do not pair up");
    assert_eq!(r.raw(), None);
}

#[test]
fn the_merge_adds_and_never_takes_away() {
    let mut r = rig();
    assert!(r.adopt(&entry(&r, "r1", 10.0, &["g1"])));
    assert!(!r.adopt(&entry(&r, "r1", 10.0, &["g1"])), "the same copy again changes nothing");
    assert!(!r.adopt(&entry(&r, "r1", 10.0, &[])), "a copy that knows fewer receipts takes none away");
    assert_eq!(r.items()[0]["deliveredTo"], json!(["g1"]));
    let mut e = entry(&r, "r1", 10.0, &["g2"]);
    e["wokenFor"] = json!(["g3"]);
    e["unsealedFor"] = json!(["g4"]);
    assert!(r.adopt(&e));
    let i = &r.items()[0];
    assert_eq!(i["deliveredTo"], json!(["g1", "g2"]));
    assert_eq!(i["wokenFor"], json!(["g3"]));
    assert!(i.get("unsealedFor").is_none(), "what another device could not seal stays there");
}

#[test]
fn an_older_state_never_replaces_a_newer_one() {
    let mut r = rig();
    assert!(r.adopt(&entry(&r, "r2", 20.0, &["g1"])));
    assert!(!r.adopt(&entry(&r, "r1", 10.0, &[])), "older");
    assert!(!r.adopt(&entry(&r, "r1", 20.0, &[])), "as old");
    assert_eq!(r.items()[0]["relayId"], json!("r2"));
    assert!(r.adopt(&entry(&r, "r3", 30.0, &[])), "newer");
    let items = r.items();
    assert_eq!(items.len(), 1, "one entry per thing");
    assert_eq!(items[0]["relayId"], json!("r3"));
    assert_eq!(items[0]["deliveredTo"], json!([]), "the newer state brings its own receipts");
}

#[test]
fn a_sisters_end_removes_only_that_state() {
    let mut r = rig();
    assert!(r.adopt(&entry(&r, "r1", 10.0, &[])));
    let other = json!({ "t": "contact_scan_request", "from_device_id": "abc" });
    let key = r.ask(json!({ "q": "key", "payload": other }));
    assert!(r.adopt(&json!({ "key": key, "payload": other, "createdAt": 5.0, "relayId": "q1", "deliveredTo": [] })));
    assert_eq!(r.act(json!({ "op": "forget", "relayId": "nope" }))["taken"], json!(false));
    assert_eq!(r.act(json!({ "op": "forget", "relayId": "r1" }))["taken"], json!(true));
    let items = r.items();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["relayId"], json!("q1"));
}

#[test]
fn a_strangers_request_from_a_sister_keeps_the_reserve() {
    let mut r = rig();
    let payload = json!({ "t": "stranger_request", "from_device_id": "abc" });
    let key = r.ask(json!({ "q": "key", "payload": payload }));
    let e = json!({ "key": key, "payload": payload, "createdAt": 1.0, "relayId": "s1", "deliveredTo": [] });
    let out = r.act(json!({ "op": "adopt", "entry": e.to_string(), "shelfMax": 1000.0 }));
    assert_eq!(out["taken"], json!(false));
    assert_eq!(out["refused"], json!("reserve"));
    assert_eq!(r.raw(), None);
}
