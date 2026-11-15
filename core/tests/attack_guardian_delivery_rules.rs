//! Attacks on the pure rules of card 2's guardian delivery queue (cover 4456,
//! piece 4456an): a pot id from a sister device is read only in its exact
//! form; an entry that is no held package never gets a pot id; a refused
//! package is never tried again by itself; `via` never names another device
//! than mine and never rides on a package I signed; the signed string of each
//! kind is the receiver's own and no kind without a signature gets one; the
//! JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(m: &AppModel, b: Value) -> Value {
    m.query(Card::Account, json!({ "guardianOutbox": b })).unwrap()
}

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

#[test]
fn a_pot_id_is_read_only_in_its_exact_form() {
    let m = rig();
    for bent in ["", "x", "a/b", "a/b/", "a/b/1.5", "a/b/-1", "a/b/1e3", "a/b/ 1", "a/b/1x"] {
        assert_eq!(q(&m, json!({ "q": "potParse", "id": bent })), Value::Null, "{bent}");
    }
    let p: Value = serde_json::from_str(q(&m, json!({ "q": "potParse", "id": "K/contact:a/b/9" })).as_str().unwrap()).unwrap();
    assert_eq!(p, json!({ "child": "K", "key": "contact:a/b", "createdAt": 9 }), "the key may hold slashes, the child may not");
}

#[test]
fn an_entry_that_is_no_held_package_gets_no_pot_id() {
    let m = rig();
    for bent in [json!(null), json!({ "childId": 1, "key": "k", "createdAt": 1 }), json!({ "childId": "c", "key": "k", "createdAt": "1" }), json!({ "childId": "c", "createdAt": 1 }), json!([1])] {
        assert_eq!(q(&m, json!({ "q": "potId", "item": bent.clone() })), json!(""), "{bent}");
    }
}

#[test]
fn a_refused_package_is_never_tried_by_itself() {
    let m = rig();
    for refused in [json!(1), json!("x"), json!(true), json!([0])] {
        assert_eq!(q(&m, json!({ "q": "trying", "item": { "refusedAt": refused.clone() } })), json!(false), "{refused}");
    }
    assert_eq!(q(&m, json!({ "q": "trying", "item": { "refusedAt": 0 } })), json!(true));
}

#[test]
fn via_names_only_me_and_never_on_my_own_package() {
    let m = rig();
    let out = |msg: Value, me: &str| -> Value { serde_json::from_str(q(&m, json!({ "q": "via", "message": msg.to_string(), "me": me })).as_str().unwrap()).unwrap() };
    assert!(out(json!({ "parent_id": "ME" }), "ME").get("via").is_none(), "my own package goes as it is");
    assert_eq!(out(json!({ "parent_id": "SIS", "via": "EVIL" }), "ME")["via"], "ME", "a carried via is replaced by mine");
    assert!(out(json!({ "parent_id": "SIS" }), "").get("via").is_none(), "without my id no via");
}

#[test]
fn no_kind_without_a_signature_gets_a_signed_string() {
    let m = rig();
    for t in ["child_profile_sync", "child_profile_report", "", "CHILD_CONTACT_APPROVED"] {
        assert_eq!(q(&m, json!({ "q": "signed", "child": "K", "message": json!({ "type": t, "timestamp": "T" }).to_string() })), Value::Null, "{t}");
    }
    let a = q(&m, json!({ "q": "signed", "child": "K", "message": json!({ "type": "child_contact_approved", "contact_device_id": "C", "timestamp": "T", "display_name_encrypted": "D" }).to_string() }));
    let b = q(&m, json!({ "q": "signed", "child": "L", "message": json!({ "type": "child_contact_approved", "contact_device_id": "C", "timestamp": "T", "display_name_encrypted": "D" }).to_string() }));
    assert_ne!(a, b, "the child is in the string — the receiver's own id, never the wire's");
}

#[test]
fn bent_questions_are_refused() {
    let m = rig();
    for b in [json!({ "q": "key", "kind": "evil", "id": "x" }), json!({ "q": "via", "me": "M" }), json!({ "q": "potParse" }), json!({ "q": "signed", "child": "K" })] {
        assert!(m.query(Card::Account, json!({ "guardianOutbox": b.clone() })).is_err(), "{b}");
    }
}
