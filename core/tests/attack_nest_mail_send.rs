//! Attacks on card 10's Nest mail send (4459f, `core/src/cards/cloud/nest_mail.rs`):
//! a mail for another identity's line or to my own Nest, a receipt the
//! packet does not name, a resend storm, a mail that never leaves the open
//! list, a body sent through the server, an oversized mail, a Nest receipt
//! from another Nest or of the wrong shape. Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestMail": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

const ME: &str = "AC-AAAA-1111-2222-3333-4444-0001";
const BEN: &str = "AC-BBBB-1111-2222-3333-4444-0001";

/// Only my own identity's line, never to my own Nest, never with a touch.
#[test]
fn who_may_hand_over() {
    let room = format!("{ME}:{BEN}");
    let may = |me: &str, nest: &str, room: &str, touch: bool| q(json!({ "q": "offerMay", "me": t(json!(me)), "nestId": nest, "roomId": room, "touch": touch }));
    assert_eq!(may(ME, "AC-NEST-1", &room, false), json!(true));
    assert_eq!(may(ME, "aaaa-1111-2222-3333-4444-0001", &room, false), json!(false), "my own Nest");
    assert_eq!(may(ME, "AC-NEST-1", &format!("AC-HAUS:{BEN}"), false), json!(false), "a further identity's line");
    assert_eq!(may(ME, "AC-NEST-1", &room, true), json!(false), "a touch to sign");
    assert_eq!(may("", "AC-NEST-1", &room, false), json!(false));
}

/// A receipt clears only what the packet (or the caller) names.
#[test]
fn a_receipt_clears_only_what_is_named() {
    let ids = |tag: &str, payload: &str| q(json!({ "q": "receiptIds", "tag": tag, "payload": payload }));
    assert_eq!(ids("circle:moment", r#"{"id":"m1"}"#), Value::Null, "an id of another kind clears nothing");
    assert_eq!(ids("untagged:message", r#"{"id":["m1"]}"#), Value::Null);
    assert_eq!(ids("untagged:message", r#"{"_ob":"o","id":"m"}"#), json!({ "msgIds": [], "packetIds": ["o"] }));
    let given = q(json!({ "q": "offerIds", "receipt": t(json!({ "msgIds": [], "packetIds": [] })), "tag": "untagged:message", "payload": r#"{"id":"m1"}"# }));
    assert_eq!(given, json!({ "msgIds": ["m1"], "packetIds": [] }), "an empty receipt falls back to the packet");
}

/// The same mail is not sent again within 60 s or while on the line; an
/// open mail not on the line is forgotten after 10 minutes, one on the line
/// never.
#[test]
fn no_storm_no_forever() {
    let hold = |had: Value, now: f64| q(json!({ "q": "resendHold", "had": t(had), "now": now }));
    assert_eq!(hold(json!({ "at": 0, "running": false }), 59_999.0), json!(true));
    assert_eq!(hold(json!({ "at": 0, "running": false }), 60_000.0), json!(false));
    assert_eq!(hold(json!({ "at": 0, "running": true }), 1e12), json!(true));
    assert_eq!(hold(Value::Null, 0.0), json!(false));
    let swept = q(json!({ "q": "pendingSweep", "now": 600_001.0, "pending": t(json!([{ "id": "a", "at": 0, "running": false }, { "id": "b", "at": 0, "running": true }, { "id": "c", "at": 1, "running": false }])) }));
    assert_eq!(swept, json!(["a"]));
}

/// A body never goes through the server; the line only within its head cap.
#[test]
fn a_body_never_through_the_server() {
    let way = |line: bool, open: bool, body: bool| q(json!({ "q": "way", "line": line, "open": open, "body": body }));
    assert_eq!(way(false, false, true), json!("none"));
    assert_eq!(way(true, false, true), json!("line"));
    assert_eq!(way(true, false, false), json!("inbox"));
    assert_eq!(way(true, true, false), json!("line"));
    assert_eq!(q(json!({ "q": "lineFits", "hasLine": true, "innerLen": 524_289.0 })), json!(false));
    assert_eq!(q(json!({ "q": "inboxFits", "sealed": 15_044_154.0 })), json!(false));
    assert_eq!(q(json!({ "q": "inboxFits", "sealed": 15_044_153.0 })), json!(true));
}

/// A receipt's frame: the right type and version with an id, from exactly
/// the Nest the mail went to, with a time, a signature and a key.
#[test]
fn only_the_nests_own_receipt() {
    let ack = json!({ "type": "nest_mail_ack", "v": 1, "id": "i", "nest": "AC-NEST-1", "at": "t", "sig": "s", "jwk": { "x": "x" } });
    assert_eq!(q(json!({ "q": "ackHead", "msg": t(ack.clone()) })), json!(true));
    assert_eq!(q(json!({ "q": "ackBody", "msg": t(ack.clone()), "nestId": "nest-1" })), json!(true));
    assert_eq!(q(json!({ "q": "ackBody", "msg": t(ack.clone()), "nestId": "AC-NEST-2" })), json!(false));
    for (k, v) in [("type", json!("nest_carry_ack")), ("v", json!(2)), ("id", json!(5))] {
        let mut a = ack.clone();
        a[k] = v;
        assert_eq!(q(json!({ "q": "ackHead", "msg": t(a) })), json!(false), "{k}");
    }
    for k in ["at", "sig", "jwk"] {
        let mut a = ack.clone();
        a.as_object_mut().unwrap().remove(k);
        assert_eq!(q(json!({ "q": "ackBody", "msg": t(a), "nestId": "AC-NEST-1" })), json!(false), "{k}");
    }
}
