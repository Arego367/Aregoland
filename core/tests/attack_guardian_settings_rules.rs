//! Attacks on card 2's guardian settings delivery rules (cover 4456, piece
//! 4456aq): a device mark never serves a device that is not linked, a child
//! mark never another child's devices; an incomplete build never clears its
//! mark, and every device that missed something keeps its own; a sister's
//! mark is taken once and only as text; a re-delivery goes past the server
//! only when asked and only when its stamp is really older than the window;
//! a device refused for good is never marked, nothing is marked with the hold
//! off, the audit note only when something went out; the JSON face refuses
//! bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    (AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) }), store)
}

fn q(m: &AppModel, b: Value) -> Value {
    m.query(Card::Account, json!({ "guardianDelivery": b })).unwrap()
}

#[test]
fn a_mark_serves_only_its_own_linked_devices() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_LINKED_CHILDREN, json!([{ "childId": "A1", "displayName": "Mia", "groupId": "A1" }, { "childId": "A2", "displayName": "Mia", "groupId": "A1" }, { "childId": "B1", "displayName": "Ben" }]).to_string().as_bytes()).unwrap();
    assert_eq!(q(&m, json!({ "q": "plan", "entry": "dev:EVIL" })), json!({ "group": "EVIL", "devices": [] }), "a device nobody linked is never served");
    assert_eq!(q(&m, json!({ "q": "plan", "entry": "A1" }))["devices"], json!(["A1", "A2"]), "the child's own devices");
    assert!(!q(&m, json!({ "q": "plan", "entry": "A1" }))["devices"].as_array().unwrap().contains(&json!("B1")), "never another child's");
    assert_eq!(q(&m, json!({ "q": "plan", "entry": "dev:" }))["devices"], json!([]), "a mark without a device serves nobody");
    assert_eq!(q(&m, json!({ "q": "verdict", "devices": [], "keyed": ["A1"] }))["verdict"], "drop");
}

#[test]
fn an_incomplete_build_never_clears_and_every_missed_device_keeps_its_mark() {
    let (m, _) = rig();
    assert_eq!(q(&m, json!({ "q": "keep", "entry": "A1", "missed": [], "incomplete": true })), json!(["A1"]), "incomplete: the mark stays");
    assert_eq!(q(&m, json!({ "q": "keep", "entry": "A1", "missed": ["A2", "A1"], "incomplete": false })), json!(["dev:A2", "dev:A1"]), "each missed device its own mark");
    assert_eq!(q(&m, json!({ "q": "verdict", "devices": ["A1", "A2"], "keyed": [] }))["verdict"], "keep", "no key: kept, not served");
}

#[test]
fn a_sisters_mark_is_taken_once_and_only_as_text() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_CHILD_RESEND_PENDING, json!(["K1"]).to_string().as_bytes()).unwrap();
    for bent in [json!({ "entry": "K1" }), json!({ "entry": 5 }), json!({ "entry": "" }), json!({ "entry": ["K9"] }), json!(null)] {
        assert_eq!(q(&m, json!({ "q": "adoptable", "item": bent.clone() })), Value::Null, "{bent}");
    }
    assert_eq!(q(&m, json!({ "q": "adoptable", "item": { "entry": "K9", "at": { "x": 1 } } }))["at"], Value::Null, "a stamp that is no text is none");
}

#[test]
fn past_the_server_only_when_asked_and_really_old() {
    let (m, _) = rig();
    let now = 1_000_000_000.0;
    let past = |redelivery: bool, stamp: Option<f64>| {
        let mut b = json!({ "q": "pastServer", "redelivery": redelivery, "now": now });
        if let Some(s) = stamp {
            b["stamp"] = json!(s);
        }
        q(&m, b)
    };
    assert_eq!(past(false, Some(0.0)), json!(false), "a first sending always asks the server");
    assert_eq!(past(true, None), json!(false), "no stamp: the server decides");
    assert_eq!(past(true, Some(now - 240_000.0)), json!(false), "exactly the window: still the server");
    assert_eq!(past(true, Some(now + 600_000.0)), json!(false), "a stamp in the future never skips the server");
    assert_eq!(past(true, Some(now - 240_001.0)), json!(true));
}

#[test]
fn a_refused_device_is_never_marked_and_the_audit_only_when_something_went_out() {
    let (m, _) = rig();
    let o = json!({ "targets": 3, "delivered": 0, "keyless": ["K1"], "failed": ["K2"], "refused": ["K3"], "refusalCode": "not_guardian", "payload": true, "anyKey": true, "hold": true });
    let out = q(&m, json!({ "q": "outcome", "o": o.clone() }));
    assert_eq!(out["mark"], json!(["K1", "K2"]), "the refused device is not marked — it cannot heal");
    assert_eq!(out["audit"], json!(false), "nothing went out: no audit note");
    let mut off = o.clone();
    off["hold"] = json!(false);
    assert_eq!(q(&m, json!({ "q": "outcome", "o": off }))["mark"], json!([]), "hold off: the caller keeps the books");
    let mut none = o;
    none["payload"] = json!(false);
    none["anyKey"] = json!(false);
    assert_eq!(q(&m, json!({ "q": "outcome", "o": none }))["result"]["missingKey"], json!(false), "no value to seal: no key missing");
}

#[test]
fn an_empty_profile_of_the_person_stands_and_no_device_fills_in() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_CHILD_PROFILES, json!({ "A1": "", "A2": { "displayName": "x" } }).to_string().as_bytes()).unwrap();
    assert_eq!(q(&m, json!({ "q": "profileSource", "group": "A1", "devices": ["A2"] })), json!("A1"));
    assert_eq!(q(&m, json!({ "q": "profileSource", "group": "Z", "devices": [] })), Value::Null);
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let (m, _) = rig();
    for bent in [
        json!({ "q": "plan" }),
        json!({ "q": "verdict", "devices": "A1", "keyed": [] }),
        json!({ "q": "keep", "entry": "A1", "missed": [], "incomplete": "no" }),
        json!({ "q": "pastServer", "redelivery": true, "now": "x" }),
        json!({ "q": "outcome", "o": { "targets": 1 } }),
        json!({ "q": "categoriesWaiting", "devices": [], "now": 1, "held": "x" }),
        json!({ "q": "profileWaiting", "group": "A1", "devices": [] }),
    ] {
        assert!(m.query(Card::Account, json!({ "guardianDelivery": bent.clone() })).is_err(), "{bent}");
    }
}
