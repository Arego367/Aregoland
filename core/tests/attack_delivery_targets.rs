//! Attacks on the fan-out's face (4454ag, card 0's part `delivery`): this
//! device sent to itself, one device twice, a device of the book that belongs
//! to no anchor, two strangers taken for one person, shapes the face does not
//! know.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: Value) -> Result<Value, ()> {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => Ok(serde_json::from_str(&s).unwrap()),
        _ => Err(()),
    }
}

fn ids(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|t| t["deviceId"].as_str().unwrap().to_string()).collect()
}

/// Never to this device, never one device twice, never a device no anchor brings.
#[test]
fn no_self_no_twice_no_stranger() {
    let m = model();
    let book = json!({ "a1": { "devices": [{ "deviceId": "a1", "isMain": true }, { "deviceId": "a2", "isMain": false }, { "deviceId": "me", "isMain": false }] },
                       "x": { "devices": [{ "deviceId": "evil", "isMain": false }] } });
    let got = ask(&m, json!({ "q": "targetsFor", "kind": "calendar", "from": "me", "anchors": ["a1", "a2", "me", "a1"], "book": book })).unwrap();
    assert_eq!(ids(&got), vec!["a1", "a2"]);
    assert!(!ids(&got).iter().any(|d| d == "evil"), "a book entry of no anchor is nobody's target");
    let fan = ask(&m, json!({ "q": "fanOut", "anchors": ["a1", "a1"], "exclude": "a2", "book": book })).unwrap();
    assert_eq!(fan, json!(["a1", "me"]));
}

/// A row that sends to the anchors only never fans out, whatever the book says.
#[test]
fn anchor_only_ignores_the_book() {
    let m = model();
    let book = json!({ "p": { "devices": [{ "deviceId": "p2", "isMain": true }], "calls": [{ "deviceId": "p3", "isMain": false, "isKnown": false }] } });
    let got = ask(&m, json!({ "q": "targetsFor", "kind": "space-leave", "from": "me", "anchors": ["p"], "book": book })).unwrap();
    let how = ask(&m, json!({ "q": "rules" })).unwrap()["space-leave"]["targets"]["how"].clone();
    if how == json!("anchor-only") {
        assert_eq!(ids(&got), vec!["p"]);
    }
}

/// Two devices are one person only by their person ids; empty ids are nobody.
#[test]
fn one_person_only_by_the_person_ids() {
    let m = model();
    let same = |a: &str, b: &str, pa: &str, pb: &str| ask(&m, json!({ "q": "sameAccount", "a": a, "b": b, "personA": pa, "personB": pb })).unwrap();
    assert_eq!(same("x", "y", "x", "y"), json!(false));
    assert_eq!(same("x", "y", "p", "p"), json!(true));
    assert_eq!(same("", "", "", ""), json!(false));
    assert_eq!(same("x", "x", "q", "r"), json!(true), "one device is its own person");
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let m = model();
    for q in [
        json!({ "q": "targetsFor", "kind": "nope", "from": "me", "anchors": [] }),
        json!({ "q": "targetsFor", "kind": "message", "from": "me", "anchors": [1] }),
        json!({ "q": "targetsFor", "kind": "message", "from": "me", "anchors": [], "book": { "a": { "teleport": 1 } } }),
        json!({ "q": "fanOut", "anchors": "a" }),
        json!({ "q": "sameAccount", "a": "x" }),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
}
