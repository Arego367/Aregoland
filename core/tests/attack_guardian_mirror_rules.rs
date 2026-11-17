//! Attacks on card 2's guardian mirror and safe-default rules (cover 4456,
//! piece 4456bp): a server that reports children while this device lists none
//! never makes the guardian's mirrors drop; an entry from a sister device
//! without the pot's shape is refused before „one of my children" is asked; a
//! name that is no mirrored category is never adopted; below 12 the reset
//! never blocks strangers' requests, from 12 it always does, and the safe set
//! has no switch on; the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn q(m: &AppModel, part: &str, b: Value) -> Value {
    m.query(Card::Account, json!({ part: b })).unwrap()
}

#[test]
fn an_empty_list_never_drops_mirrors_while_the_server_has_children() {
    let m = rig();
    for n in [1, 3, 99] {
        assert_eq!(q(&m, "guardianMirror", json!({ "q": "keepIds", "rows": [], "serverChildCount": n })), Value::Null, "{n}");
    }
}

#[test]
fn a_bent_entry_is_refused_and_no_foreign_name_adopted() {
    let m = rig();
    for item in [json!({ "childId": "K", "key": "__proto__" }), json!({ "childId": "K", "key": "visible_spaces" }), json!(0), json!("")] {
        assert_eq!(q(&m, "guardianMirror", json!({ "q": "shapeOk", "pot": "setting", "item": item.clone() })), json!(false), "{item}");
    }
    for ids in [json!("H1"), json!({ "0": "H1" }), json!(5)] {
        assert_eq!(q(&m, "guardianMirror", json!({ "q": "shapeOk", "pot": "spaces", "item": { "childId": "K", "ids": ids.clone() } })), json!(false), "{ids}");
    }
    assert_eq!(q(&m, "guardianMirror", json!({ "q": "admits", "what": "adopt", "args": { "childId": "K", "key": ["fsk"], "at": "T" } })), json!(false), "a key that is no text");
}

#[test]
fn the_reset_blocks_requests_exactly_from_twelve_and_switches_everything_off() {
    let m = rig();
    for (level, blocks) in [(0.0, false), (6.0, false), (11.99, false), (12.0, true), (18.0, true)] {
        let order = q(&m, "guardianApply", json!({ "q": "resetOrder", "level": level }));
        assert_eq!(order.as_array().unwrap().contains(&json!("requests")), blocks, "{level}");
        assert_eq!(order[0], json!("notif"), "notifications first");
    }
    let safe: Value = serde_json::from_str(q(&m, "guardianApply", json!({ "q": "safeChild", "triggerKeys": ["a", "b"] })).as_str().unwrap()).unwrap();
    for part in ["notif", "triggers"] {
        assert!(safe[part].as_object().unwrap().values().all(|v| v == &json!(false)), "{part}");
    }
    assert_eq!(safe["content"]["chat_preview"], json!("none"));
}

#[test]
fn the_json_face_refuses_bent_questions() {
    let m = rig();
    for (part, b) in [
        ("guardianMirror", json!({ "q": "admits", "what": "drop", "args": {} })),
        ("guardianMirror", json!({ "q": "potId", "pot": "other", "item": {} })),
        ("guardianMirror", json!({ "q": "keepIds", "rows": "x", "serverChildCount": 0 })),
        ("guardianMirror", json!({ "q": "isKey" })),
        ("guardianApply", json!({ "q": "safeChild", "triggerKeys": [1] })),
        ("guardianApply", json!({ "q": "resetOrder", "level": "12" })),
        ("guardianDelivery", json!({ "q": "payloads", "group": "G", "aliases": ["G"], "mirrorKeys": ["fsk"] })),
    ] {
        assert!(m.query(Card::Account, json!({ part: b.clone() })).is_err(), "{b}");
    }
}
