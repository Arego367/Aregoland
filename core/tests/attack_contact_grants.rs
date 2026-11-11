//! Attacks on the contact grants part (cover 4456, piece 4456f): a release
//! lets a child talk to a contact and a revoke takes that away, so an older
//! report must never bring back or take away a newer state, a deletion note
//! must win over a stale grant, an acknowledgement must clear only the revoke
//! it names and never one of another contact, a flood must not stack revokes,
//! the delivery stamp keeps its form, and the JSON face refuses bent questions.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> (AppModel, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(1_794_312_000_000) };
    (AppModel::new(cx), store)
}

fn act(m: &mut AppModel, a: Value) -> Value {
    m.act(Card::Account, json!({ "contactGrants": a })).unwrap()
}

fn adopt(m: &mut AppModel, granted: bool, at: f64, resurrected: bool) -> Value {
    let report = json!({ "childId": "K", "contactId": "C", "granted": granted, "atMs": at }).to_string();
    act(m, json!({ "op": "adopt", "report": report, "resurrected": resurrected }))
}

#[test]
fn an_older_report_never_turns_a_newer_state() {
    let (mut m, store) = rig();
    assert_eq!(adopt(&mut m, true, 2000.0, false)["did"], json!(true));
    // An older revoke does not take the newer grant away.
    assert_eq!(adopt(&mut m, false, 1999.0, false)["did"], json!(false));
    assert!(store.get(&keys::AREGOLAND_CALL_GRANTS).unwrap().is_some());
    // An older grant does not overwrite it either.
    assert_eq!(adopt(&mut m, true, 1500.0, false)["did"], json!(false));
    // A grant the deletion note covers stays out, however new it claims to be.
    act(&mut m, json!({ "op": "drop", "child": "K", "contact": "C" }));
    assert_eq!(adopt(&mut m, true, 9e12, true)["did"], json!(false));
    assert!(store.get(&keys::AREGOLAND_CALL_GRANTS).unwrap().is_none());
    // Times that are no positive number are no report.
    for bad in [0.0, -1.0] {
        assert_eq!(adopt(&mut m, true, bad, false)["did"], json!(false));
    }
}

#[test]
fn an_ack_clears_only_the_revoke_it_names() {
    let (mut m, store) = rig();
    act(&mut m, json!({ "op": "enqueue", "child": "K", "contact": "C", "now": 1000 }));
    act(&mut m, json!({ "op": "enqueue", "child": "K", "contact": "D", "now": 1000 }));
    // Another revoke's stamp clears nothing.
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "C", "deliveryAt": "999", "timestamp": "2026-11-10T12:00:00.000Z" }));
    assert_eq!(out["cleared"], json!(false));
    // The right stamp clears C and only C.
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "C", "deliveryAt": "1000", "timestamp": "2026-11-10T12:00:00.000Z" }));
    assert_eq!(out["cleared"], json!(true));
    let left: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_PENDING_CONTACT_REVOKES).unwrap().unwrap()).unwrap();
    assert_eq!(left.as_array().unwrap().len(), 1);
    assert_eq!(left[0]["contactId"], json!("D"));
    // An unstamped ack older than the revoke is a replay.
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "D", "deliveryAt": "", "timestamp": "1970-01-01T00:00:00.500Z" }));
    assert_eq!(out["cleared"], json!(false));
}

#[test]
fn an_ack_without_a_held_revoke_or_a_signature_is_nothing() {
    let (m, _) = rig();
    let ack = |msg: Value| m.query(Card::Account, json!({ "contactGrants": { "q": "ack", "msg": msg } })).unwrap();
    assert_eq!(ack(json!({ "child_id": "K", "contact_device_id": "C", "child_public_key_jwk": {}, "signature": "s", "timestamp": "t" })), Value::Null);
    assert_eq!(ack(json!({ "child_id": "K", "contact_device_id": "C" })), json!({ "unsigned": true }));
    assert_eq!(ack(json!({ "child_id": 5, "contact_device_id": "C" })), Value::Null);
}

#[test]
fn a_revoke_flood_holds_each_pair_once() {
    let (mut m, store) = rig();
    for i in 0..100 {
        act(&mut m, json!({ "op": "enqueue", "child": "K", "contact": "C", "now": i }));
    }
    let held: Value = serde_json::from_slice(&store.get(&keys::AREGOLAND_PENDING_CONTACT_REVOKES).unwrap().unwrap()).unwrap();
    assert_eq!(held.as_array().unwrap().len(), 1);
    assert_eq!(held[0]["createdAt"], json!(0), "the first revoke's stamp stays");
}

#[test]
fn the_delivery_stamp_keeps_its_form() {
    let (m, _) = rig();
    let at = |raw: Value| m.query(Card::Account, json!({ "contactGrants": { "q": "deliveryAt", "raw": raw } })).unwrap();
    for bad in [json!("12345678901234567"), json!("1e5"), json!("-1"), json!(" 1"), json!(15), json!([1])] {
        assert_eq!(at(bad.clone()), json!(""), "{bad}");
    }
    assert_eq!(at(json!("0001")), json!("0001"));
}

#[test]
fn bent_questions_are_refused() {
    let (mut m, _) = rig();
    for q in [json!({ "q": "signed", "kind": "steal", "child": "K", "contact": "C", "ts": "t", "deliveryAt": "" }), json!({ "q": "grantId", "child": "K" }), json!({ "q": "revokePairs" })] {
        assert!(m.query(Card::Account, json!({ "contactGrants": q.clone() })).is_err(), "{q}");
    }
    for a in [json!({ "op": "adopt", "report": "x", "resurrected": false }), json!({ "op": "enqueue", "child": "K", "contact": "C" }), json!({ "op": "dropForChildren", "children": [5] })] {
        assert!(m.act(Card::Account, json!({ "contactGrants": a.clone() })).is_err(), "{a}");
    }
}

/// 4616c (Aras 4690h): the child's outcome decides the held revoke — „did not
/// work" keeps it and marks it, „decides itself" and removed end it; the
/// outcome is signed in, so a relayed ack cannot swap it; a revoke held for a
/// child that left goes with the child (4616b).
#[test]
fn the_childs_outcome_decides_the_held_revoke() {
    let (mut m, store) = rig();
    let held = |store: &Arc<MemoryStore>| -> Value {
        store.get(&keys::AREGOLAND_PENDING_CONTACT_REVOKES).unwrap().map_or(json!([]), |b| serde_json::from_slice(&b).unwrap())
    };
    act(&mut m, json!({ "op": "enqueue", "child": "K", "contact": "C", "now": 1000 }));
    act(&mut m, json!({ "op": "enqueue", "child": "K", "contact": "D", "now": 1000 }));
    act(&mut m, json!({ "op": "enqueue", "child": "L", "contact": "C", "now": 1000 }));
    let ts = "2026-11-10T12:00:00.000Z";
    // Failed: kept, marked once.
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "C", "deliveryAt": "1000", "timestamp": ts, "outcome": "failed" }));
    assert_eq!((out["cleared"].clone(), out["failed"].clone(), out["changed"].clone()), (json!(false), json!(true), json!(true)));
    assert_eq!(held(&store)[0]["failed"], json!(true));
    assert_eq!(held(&store).as_array().unwrap().len(), 3);
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "C", "deliveryAt": "1000", "timestamp": ts, "outcome": "failed" }));
    assert_eq!(out["changed"], json!(false));
    // A failed ack for another revoke's stamp marks nothing.
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "D", "deliveryAt": "999", "timestamp": ts, "outcome": "failed" }));
    assert_eq!(out["why"], json!("other"));
    // Removed after a failure ends it and names the outcome.
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "C", "deliveryAt": "1000", "timestamp": ts }));
    assert_eq!((out["cleared"].clone(), out["outcome"].clone()), (json!(true), json!("removed")));
    // „Decides itself" ends it too.
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "D", "deliveryAt": "1000", "timestamp": ts, "outcome": "self" }));
    assert_eq!((out["cleared"].clone(), out["outcome"].clone()), (json!(true), json!("self")));
    // An unknown outcome is the plain ack, never a third state.
    act(&mut m, json!({ "op": "enqueue", "child": "K", "contact": "E", "now": 1000 }));
    let out = act(&mut m, json!({ "op": "ackClear", "child": "K", "contact": "E", "deliveryAt": "1000", "timestamp": ts, "outcome": "maybe" }));
    assert_eq!(out["outcome"], json!("removed"));

    // The outcome is in the signed string; the plain ack keeps the old one.
    let q = |o: Option<&str>| {
        let mut v = json!({ "q": "signed", "kind": "ack", "child": "K", "contact": "C", "ts": "t", "deliveryAt": "1000" });
        if let Some(o) = o { v["outcome"] = json!(o); }
        m.query(Card::Account, json!({ "contactGrants": v })).unwrap()
    };
    assert_eq!(q(None), json!("Krevoke_contact_child_ackCt|1000"));
    assert_eq!(q(Some("self")), json!("Krevoke_contact_child_ackCt|1000|self"));
    assert_ne!(q(Some("self")), q(Some("failed")));
    // The ack question signs over what the message says.
    let msg = json!({ "child_id": "L", "contact_device_id": "C", "child_public_key_jwk": {}, "signature": "s", "timestamp": "t", "delivery_at": "1000", "outcome": "failed" });
    let plan = m.query(Card::Account, json!({ "contactGrants": { "q": "ack", "msg": msg } })).unwrap();
    assert_eq!((plan["outcome"].clone(), plan["data"].clone()), (json!("failed"), json!("Lrevoke_contact_child_ackCt|1000|failed")));

    // The child L left: its held revoke goes with it.
    let out = act(&mut m, json!({ "op": "dropForChildren", "children": ["L"] }));
    assert_eq!(out["revokes"], json!(1));
    assert!(held(&store).as_array().unwrap().iter().all(|p| p["childId"] != json!("L")));
}
