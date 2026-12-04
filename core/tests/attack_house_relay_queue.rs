//! Attacks on the Haus relay queue (4460cu). The entries lie in the travelling
//! pot, written by any own device:
//!
//! 1. Taking a sent message off never takes a newer one of the same action
//!    queued meanwhile — only exactly the message that went.
//! 2. A removal that takes nothing answers `null`: nothing is written (a
//!    write would announce the pot and wake every own device).
//! 3. Queuing a message drops only the entries of its own action; no other
//!    entry of the line is lost, in either part.

mod people_rig;

use aregoland_core::viewmodel::Card;
use people_rig::{rig, Rig};
use serde_json::{json, Value};

fn ask(r: &mut Rig, part: &str, q: &str, args: Value) -> Value {
    let mut c = serde_json::Map::new();
    c.insert(part.into(), json!({ "q": q, "args": args.to_string() }));
    let Ok(Value::String(t)) = r.m.query(Card::Day, Value::Object(c)) else { panic!("{part} {q}") };
    serde_json::from_str::<Value>(&t).unwrap()["v"].clone()
}

fn e(key: &str, n: u32) -> Value {
    json!({ "key": key, "msg": { "kind": "sync", "n": n }, "ackId": format!("c-{n}") })
}

#[test]
fn a_newer_message_survives_the_old_ones_removal() {
    let mut r = rig();
    let items = json!([e("sync:s:a", 2), e("book_slot:t:s", 1)]);
    let old = json!({ "kind": "sync", "n": 1 });
    assert_eq!(ask(&mut r, "bookings", "pendingDrop", json!({ "items": items, "key": "sync:s:a", "msg": old })), Value::Null);
    let now = json!({ "kind": "sync", "n": 2 });
    assert_eq!(ask(&mut r, "absence", "pendingDrop", json!({ "items": items, "key": "sync:s:a", "msg": now })), json!([e("book_slot:t:s", 1)]));
}

#[test]
fn nothing_taken_nothing_written() {
    let mut r = rig();
    let items = json!([e("a", 1), e("b", 2)]);
    for part in ["bookings", "absence"] {
        assert_eq!(ask(&mut r, part, "pendingDrop", json!({ "items": items, "key": "c" })), Value::Null, "{part}");
        assert_eq!(ask(&mut r, part, "pendingDrop", json!({ "items": [], "key": "a" })), Value::Null, "{part}");
    }
}

#[test]
fn queuing_keeps_every_other_action() {
    let mut r = rig();
    let items = json!([e("a", 1), e("b", 2), e("a", 3), e("c", 4)]);
    for part in ["bookings", "absence"] {
        assert_eq!(ask(&mut r, part, "pendingRest", json!({ "items": items, "key": "a" })), json!([e("b", 2), e("c", 4)]), "{part}");
    }
}
