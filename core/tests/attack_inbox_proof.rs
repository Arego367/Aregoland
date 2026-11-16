//! Attacks on the inbox bolt (4454bh, card 0's part `delivery`): a message
//! type that is no branch — above all the names every JavaScript object
//! carries, which the web's object table let through —, a frame that only
//! claims to be the server's, a sender that is no attested one, shapes the
//! face does not know.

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

/// No name an object carries by itself is a message type (the web let them through).
#[test]
fn prototype_names_are_no_branch() {
    let m = model();
    for t in ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf", "isPrototypeOf", "", "SPACE_SYNC", "space_sync "] {
        let r = ask(&m, json!({ "q": "ipAdmit", "type": t, "sender": "AC-1", "serverFrame": true })).unwrap();
        assert_eq!(r, json!({ "pass": false, "reason": "no-entry" }), "{t:?}");
    }
}

/// A server-attested type runs only in a server frame; an attested one only with a sender.
#[test]
fn proofs_cannot_be_claimed() {
    let m = model();
    let sa = |frame: Value, sender: Value| {
        let mut q = json!({ "q": "ipAdmit", "kind": "server-attested" });
        if frame != Value::Null { q["serverFrame"] = frame; }
        if sender != Value::Null { q["sender"] = sender; }
        ask(&m, q).unwrap()["pass"].clone()
    };
    assert_eq!(sa(json!("true"), Value::Null), false, "a frame that says so as a text");
    assert_eq!(sa(json!(1), Value::Null), false);
    assert_eq!(sa(Value::Null, json!("AC-1")), false, "a sender is no server frame");
    assert_eq!(sa(json!(true), Value::Null), true);
    let at = |sender: Value| ask(&m, json!({ "q": "ipAdmit", "kind": "attested", "sender": sender, "serverFrame": true })).unwrap()["pass"].clone();
    assert_eq!(at(json!("")), false, "an empty sender");
    assert_eq!(at(json!(7)), false, "a number is no sender");
    assert_eq!(at(json!("AC-1")), true);
    assert_eq!(ask(&m, json!({ "q": "ipAdmit", "kind": "never", "sender": "AC-1", "serverFrame": true })).unwrap()["reason"], "never-from-wire");
}

/// Every table row has a known kind, once.
#[test]
fn the_table_is_whole() {
    let m = model();
    let t = ask(&m, json!({ "q": "ipTable" })).unwrap();
    let rows = t.as_array().unwrap();
    let mut names: Vec<&str> = rows.iter().map(|r| r[0].as_str().unwrap()).collect();
    let n = names.len();
    names.sort();
    names.dedup();
    assert_eq!(names.len(), n, "each type once");
    assert!(n > 50);
}

/// Unknown shapes are refused.
#[test]
fn unknown_shapes_are_refused() {
    let m = model();
    assert!(ask(&m, json!({ "q": "ipAdmit", "kind": "trusted" })).is_err());
    assert!(ask(&m, json!({ "q": "ipAdmit", "type": "space_sync", "kind": "none" })).is_err());
    assert!(ask(&m, json!({ "q": "ipAdmit" })).is_err());
    assert!(ask(&m, json!({ "q": "ipAdmit", "type": "space_sync", "extra": 1 })).is_err());
}
