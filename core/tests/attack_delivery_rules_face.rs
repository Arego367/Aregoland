//! Attacks on the delivery table's face (4454e, card 0's part `delivery`): an
//! absence claimed for a row no absence holds or past the cap, a kind
//! smuggled in by a look-alike name, the
//! receipt id handed out for a row that never acknowledges, members and kinds
//! the face does not know.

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

/// The face asks for an absence only where the row lets it hold, and a hold
/// handed in where it does not ask changes nothing.
#[test]
fn an_absence_holds_only_where_the_row_says() {
    let m = model();
    let q = |kind: Value, attempts: u32, hold: Option<i64>| {
        let mut v = json!({ "q": "heldTriesUntil", "kind": kind, "target": "AL-P", "triesUntil": 1_000, "attempts": attempts });
        if let Some(h) = hold {
            v["hold"] = json!(h);
        }
        ask(&m, v).unwrap()
    };
    assert_eq!(q(json!("message"), 0, None), json!({ "needsHold": true }));
    assert_eq!(q(json!("message"), 0, Some(9_000)), json!(9_000));
    assert_eq!(q(json!("task"), 0, None), json!(1_000), "a task's row is not held");
    assert_eq!(q(json!("task"), 0, Some(9_000)), json!(1_000), "a hold handed in does not count where the row does not ask");
    assert_eq!(q(json!("message"), 8, Some(9_000)), json!(1_000), "past the cap nothing holds");
    assert_eq!(q(Value::Null, 0, Some(9_000)), json!(1_000), "no row, no hold");
}

/// A kind is only a kind of the table: no prototype names, no case games.
#[test]
fn a_kind_is_only_a_kind_of_the_table() {
    let m = model();
    for name in ["__proto__", "constructor", "Message", "message ", "toString", ""] {
        assert_eq!(ask(&m, json!({ "q": "knownKind", "name": name })).unwrap(), Value::Null, "{name}");
        assert_eq!(ask(&m, json!({ "q": "travellingKind", "name": name, "acknowledges": true })).unwrap(), Value::Null, "{name}");
    }
    assert!(ask(&m, json!({ "q": "waitsForReceipt", "kind": "__proto__" })).is_err());
}

/// A row that never acknowledges never hands out a receipt id, and an empty
/// id is none.
#[test]
fn no_receipt_id_where_no_receipt_comes() {
    let m = model();
    assert_eq!(ask(&m, json!({ "q": "receiptIdToward", "kind": "call", "ackId": "x", "acknowledges": true })).unwrap(), Value::Null);
    assert_eq!(ask(&m, json!({ "q": "receiptIdToward", "kind": "message", "ackId": "", "acknowledges": true })).unwrap(), Value::Null);
    assert_eq!(ask(&m, json!({ "q": "receiptIdToward", "kind": "file", "ackId": "f", "acknowledges": false })).unwrap(), Value::Null, "an old client's file is cleared by the send");
}

/// Shapes the face does not know are refused, not guessed.
#[test]
fn the_face_refuses_what_it_does_not_know() {
    let m = model();
    for q in [
        json!({ "q": "rules", "kind": "message" }),
        json!({ "q": "clearedBy", "kind": "message", "acknowledges": "yes" }),
        json!({ "q": "triesUntilFor", "kind": "message" }),
        json!({ "q": "heldTriesUntil", "kind": "message", "target": "t", "triesUntil": "soon", "attempts": 0 }),
        json!({ "q": "tryingEnded", "triesUntil": 1 }),
        json!({ "q": "wakeFor", "kind": "nope", "revoke": false }),
        json!({ "q": "receiptIdToward", "kind": "message", "ackId": 7, "acknowledges": true }),
    ] {
        assert!(ask(&m, q.clone()).is_err(), "{q}");
    }
}
