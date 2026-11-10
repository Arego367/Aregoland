//! Attacks on the device hold part (cover 4456, piece 4456d): the hold keeps
//! a child's account away from a new device until the guardian says yes, so
//! a bent server answer must never read as a status, a notice must never put
//! more than two short names on the waiting screen, an entry left by another
//! id must never count for this device, the guardian's yes and no must sign
//! apart, a nudge flood must not run past the gap, and the JSON face refuses
//! bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_304_800_000) };
    (AppModel::new(cx), store)
}

fn ask(m: &AppModel, q: Value) -> Value {
    m.query(Card::Account, json!({ "deviceHold": q })).unwrap()
}

#[test]
fn a_bent_answer_is_no_status() {
    let (m, _) = rig();
    for bent in [json!("PENDING"), json!(" pending"), json!(1), json!(null), json!(["pending"]), json!({ "status": "pending" })] {
        assert_eq!(ask(&m, json!({ "q": "status", "answer": bent })), Value::Null, "{bent}");
    }
    assert_eq!(ask(&m, json!({ "q": "status", "answer": "approved" })), json!("approved"));
}

#[test]
fn a_notice_carries_two_short_names_at_most() {
    let (m, _) = rig();
    let long = "x".repeat(10_000);
    let plain = json!({ "v": 1, "guardian_names": [long, "B", "C", "D"] }).to_string();
    let names = ask(&m, json!({ "q": "noticeNames", "plain": plain }));
    let a = names.as_array().unwrap();
    assert_eq!(a.len(), 2);
    assert_eq!(a[0].as_str().unwrap().len(), 80);
    for bent in [r#"{"v":"1","guardian_names":["A"]}"#, r#"{"v":1.5,"guardian_names":["A"]}"#, r#"{"guardian_names":["A"]}"#, r#"[1]"#, "x"] {
        assert_eq!(ask(&m, json!({ "q": "noticeNames", "plain": bent })), Value::Null, "{bent}");
    }
}

#[test]
fn another_ids_entry_never_counts_here() {
    let (mut m, store) = rig();
    store.put(&keys::AREGOLAND_DEVICE_HOLD_WAITING, br#"[{"deviceId":"OTHER","guardianNames":["Evil"],"since":1,"approved":true}]"#).unwrap();
    assert_eq!(ask(&m, json!({ "q": "waiting", "me": "ME", "now": 5 })), Value::Null);
    // Without an own entry it is marked anew — the other id's names are not taken.
    m.act(Card::Account, json!({ "deviceHold": { "op": "markOwnHeld", "me": "ME", "now": 5 } })).unwrap();
    let w: Value = serde_json::from_str(ask(&m, json!({ "q": "waiting", "me": "ME", "now": 5 })).as_str().unwrap()).unwrap();
    assert_eq!(w["guardianNames"], json!([]));
    assert_eq!(w["approved"], json!(false));
    // A refresh for nobody changes nothing.
    let out = m.act(Card::Account, json!({ "deviceHold": { "op": "refresh", "me": null, "status": "none", "now": 5 } })).unwrap();
    assert_eq!(out["changed"], json!(false));
    // A notice the server does not back is not taken.
    let out = m.act(Card::Account, json!({ "deviceHold": { "op": "acceptNotice", "me": "ME", "names": ["Evil"], "status": "free", "now": 6 } })).unwrap();
    assert_eq!(out["changed"], json!(false));
}

#[test]
fn yes_and_no_sign_apart() {
    let (m, _) = rig();
    let yes = ask(&m, json!({ "q": "signed", "kind": "answer", "args": ["G", "K", "D", "yes", "T"] }));
    let no = ask(&m, json!({ "q": "signed", "kind": "answer", "args": ["G", "K", "D", "no", "T"] }));
    assert_ne!(yes, no);
    assert!(m.query(Card::Account, json!({ "deviceHold": { "q": "signed", "kind": "answer", "args": ["G", "K", "D", "maybe", "T"] } })).is_err());
    // A request's action is part of what it signs.
    let req = ask(&m, json!({ "q": "signed", "kind": "request", "args": ["A", "N", "T"] }));
    let wd = ask(&m, json!({ "q": "signed", "kind": "withdraw", "args": ["A", "N", "T"] }));
    assert_ne!(req, wd);
}

#[test]
fn a_nudge_flood_waits_for_the_gap() {
    let (m, _) = rig();
    for dt in [0.0, 1.0, 1500.0, 2999.0] {
        assert!(ask(&m, json!({ "q": "nudge", "now": 10_000.0 + dt, "last": 10_000.0 })).get("wait").is_some(), "{dt}");
    }
    assert_eq!(ask(&m, json!({ "q": "nudge", "now": 13_000.0, "last": 10_000.0 })), json!({ "go": true }));
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [
        json!({ "q": "signed", "kind": "request", "args": ["A", "N"] }),
        json!({ "q": "signed", "kind": "steal", "args": [] }),
        json!({ "q": "waiting", "me": 5, "now": 1 }),
        json!({ "q": "nudge", "now": 1 }),
        json!({ "q": "sent", "extra": 1 }),
    ] {
        assert!(m.query(Card::Account, json!({ "deviceHold": q.clone() })).is_err(), "{q}");
    }
    for a in [
        json!({ "op": "rememberSent", "target": "not json", "at": 1 }),
        json!({ "op": "acceptNotice", "me": "ME", "names": [5], "status": "pending", "now": 1 }),
        json!({ "op": "forgetSent" }),
    ] {
        assert!(m.act(Card::Account, json!({ "deviceHold": a.clone() })).is_err(), "{a}");
    }
}
