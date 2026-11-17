//! Attacks on card 2's child guardian state rules (cover 4456, piece 4456ar):
//! a pull from outside never makes the child device send more often than the
//! gap, and a pull for another device is never answered; an empty state goes
//! out only as an answer; a contact that is gone never moves as approved; a
//! legacy value is taken only in the form the child applies; from 12 no
//! legacy profile is reported; the JSON face refuses bent questions.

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
    m.query(Card::Account, json!({ "guardianState": b })).unwrap()
}

#[test]
fn a_pull_from_outside_never_beats_the_gap_and_never_for_another_device() {
    let (m, _) = rig();
    for reason in ["pull", "connect"] {
        let out = q(&m, json!({ "q": "schedule", "reason": reason, "armed": false, "last": 100_000, "now": 100_001 }));
        assert!(out["wait"].as_f64().unwrap() >= 29_999.0, "{reason}: the gap holds");
        assert_eq!(q(&m, json!({ "q": "schedule", "reason": reason, "armed": true, "last": 0, "now": 1 }))["ignore"], json!(true), "{reason}: a waiting send is not stacked");
    }
    for (child, me) in [(json!("K2"), "K1"), (json!(""), ""), (json!(null), "K1"), (json!(["K1"]), "K1")] {
        assert_eq!(q(&m, json!({ "q": "pullAnswered", "childId": child.clone(), "me": me, "isChild": true })), json!(false), "{child}");
    }
    assert_eq!(q(&m, json!({ "q": "pullAnswered", "childId": "K1", "me": "K1", "isChild": false })), json!(false), "no child account, no answer");
}

#[test]
fn an_empty_state_goes_only_as_an_answer_and_only_from_a_child_with_a_guardian() {
    let (m, _) = rig();
    assert_eq!(q(&m, json!({ "q": "emptyStop", "child": "K1", "answerEmpty": false })), json!(true));
    assert_eq!(q(&m, json!({ "q": "open", "child": "K1", "isChild": true, "guardians": 0 })), json!(false));
    assert_eq!(q(&m, json!({ "q": "open", "child": "", "isChild": true, "guardians": 3 })), json!(false));
}

#[test]
fn a_contact_that_is_gone_never_moves_as_approved() {
    let (m, _) = rig();
    let out = q(&m, json!({ "q": "legacyContacts", "approved": ["GONE", "C1"], "contacts": json!([{ "deviceId": "C1" }]).to_string(), "subjects": { "GONE": "contact:GONE", "C1": "contact:C1" } }));
    let list: Value = serde_json::from_str(out.as_str().unwrap()).unwrap();
    assert_eq!(list, json!([{ "deviceId": "C1", "subject": "contact:C1" }]));
}

#[test]
fn a_legacy_value_is_taken_only_in_the_form_the_child_applies() {
    let (m, store) = rig();
    let value = |k: &str| q(&m, json!({ "q": "legacyPayload", "kategorie": k, "at": "T" }))["value"].clone();
    store.put(&keys::AREGOLAND_GUARDIAN_FSK_LAST, b"18").unwrap();
    assert_eq!(value("fsk"), Value::Null, "only a level a guardian sets (0, 6, 12)");
    store.put(&keys::AREGOLAND_CHILD_ALLOW_LINKS, b"yes").unwrap();
    assert_eq!(value("allow_links"), json!("false"), "links stay off unless exactly true");
    store.put(&keys::AREGOLAND_CHILD_STRANGERS, b"0").unwrap();
    assert_eq!(value("strangers"), json!("true"), "strangers stay on unless exactly false");
    store.put(&keys::AREGOLAND_NOTIFICATIONS, br#"{"push":true,"evil":1}"#).unwrap();
    let n: Value = serde_json::from_str(value("notifications").as_str().unwrap()).unwrap();
    assert_eq!(n, json!({ "push": true, "messages": false, "calls": false, "sounds": false }), "only the four flags travel");
    assert_eq!(q(&m, json!({ "q": "legacyPayload", "kategorie": "rewards", "at": "T" })), json!({ "ask": "rewards" }), "card 5's value is asked, never guessed");
}

#[test]
fn from_12_no_legacy_profile_is_reported() {
    let (m, store) = rig();
    store.put(&keys::AREGOLAND_LINKED_CHILDREN, json!([{ "childId": "A", "displayName": "a", "fsk_stufe": 12 }, { "childId": "B", "displayName": "b", "fsk_stufe": "16" }, { "childId": "C", "displayName": "c", "fsk_stufe": 6 }]).to_string().as_bytes()).unwrap();
    assert_eq!(q(&m, json!({ "q": "resendRow", "child": "A" })), Value::Null);
    assert_eq!(q(&m, json!({ "q": "resendRow", "child": "B" })), Value::Null, "a level as text counts too");
    assert_eq!(q(&m, json!({ "q": "resendRow", "child": "C" })), json!({ "groupId": null, "alId": null }));
    assert_eq!(q(&m, json!({ "q": "resendRow", "child": "Z" })), Value::Null, "not linked, not reported");
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let (m, _) = rig();
    for bent in [
        json!({ "q": "schedule", "reason": "pull", "armed": false, "last": "0", "now": 1 }),
        json!({ "q": "open", "child": "K", "isChild": "yes", "guardians": 1 }),
        json!({ "q": "legacyContacts", "approved": [], "contacts": "{", "subjects": {} }),
        json!({ "q": "legacyPayload", "kategorie": "fsk" }),
        json!({ "q": "pullFrame", "child": "K" }),
        json!({ "q": "resendRow" }),
    ] {
        assert!(m.query(Card::Account, json!({ "guardianState": bent.clone() })).is_err(), "{bent}");
    }
}
