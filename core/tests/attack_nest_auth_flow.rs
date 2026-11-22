//! Attacks on card 10's Nest door flow (5200g,
//! `core/src/cards/cloud/nest_auth_flow.rs`): a health that says `rest` in
//! another form, a „no" asked again at once, a remembered list grown without
//! bound or of other things, a retry after the caller cut the request, a
//! hand-over on any 401, an envelope head of the wrong form, an answer to
//! another request or with a status out of range, and headers that are no
//! text. Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestAuthFlow": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

#[test]
fn only_rest_exactly_one_is_yes() {
    for body in [json!({ "rest": "1" }), json!({ "rest": true }), json!({ "rest": 1.5 }), json!([1]), json!({})] {
        assert_ne!(q(json!({ "q": "restAnswer", "ok": true, "body": t(body.clone()), "noSeal": t(Value::Null) }))["answer"], "yes", "{body}");
    }
    assert_eq!(q(json!({ "q": "restAnswer", "ok": true, "body": t(json!({ "rest": 1 })), "noSeal": t(Value::Null) }))["answer"], "yes");
    // A refusal never says yes, whatever the open health says.
    for ns in [Value::Null, json!(true), json!(false)] {
        assert_ne!(q(json!({ "q": "restAnswer", "ok": false, "body": t(json!({ "rest": 1 })), "noSeal": t(ns) }))["answer"], "yes");
    }
}

#[test]
fn a_no_holds_five_minutes_only() {
    let a = |at: Value, now: f64| q(json!({ "q": "restAsked", "askedAt": t(at), "now": now }));
    assert_eq!(a(json!(0), 299_999.0), true);
    assert_eq!(a(json!(0), 300_000.0), false);
    assert_eq!(a(Value::Null, 0.0), false);
}

#[test]
fn the_remembered_list_keeps_the_newest_64_texts() {
    let list: Vec<String> = (0..64).map(|i| format!("o{i}")).collect();
    let l = q(json!({ "q": "restRemember", "list": t(json!(list)), "origin": "new" }));
    assert_eq!((l.as_array().unwrap().len(), l[0].clone(), l[63].clone()), (64, json!("o1"), json!("new")));
    assert_eq!(q(json!({ "q": "restRemember", "list": t(json!(["a"])), "origin": "a" })), Value::Null);
    assert_eq!(q(json!({ "q": "restOrigins", "stored": t(json!("[\"a\",5,null]")) })), json!(["a"]));
    assert_eq!(q(json!({ "q": "restOrigins", "stored": t(json!("kaputt")) })), json!([]));
}

#[test]
fn no_retry_once_cut_and_no_handover_on_other_refusals() {
    assert_eq!(q(json!({ "q": "retry", "aborted": true, "healthDown": false })), false);
    for (status, err) in [(401, json!("nope")), (403, json!("unauthorized")), (401, Value::Null)] {
        assert_eq!(q(json!({ "q": "handoverDue", "status": status, "error": t(err) })), false);
    }
}

#[test]
fn envelopes_and_answers_of_the_wrong_form_are_refused() {
    for h in [json!({ "v": "1" }), json!([{ "v": 1 }]), json!({ "v": 1.0001 }), Value::Null] {
        assert_eq!(q(json!({ "q": "envelopeHead", "head": t(h.clone()) })), false, "{h}");
    }
    let a = |id: &str, status: Value| q(json!({ "q": "sealedAnswer", "headId": t(json!(id)), "id": "me", "status": t(status) }))["ok"].clone();
    assert_eq!(a("other", json!(200)), false);
    for s in [json!(199), json!(600), json!(250.5), json!("x"), json!([200]), Value::Null] {
        assert_eq!(a("me", s.clone()), false, "{s}");
    }
    assert_eq!(a("me", json!(404)), true);
    let h = q(json!({ "q": "answerHeaders", "h": t(json!({ "a": 1, "b": "x", "c": { "d": "e" } })) }));
    assert_eq!(h, json!([["b", "x"]]));
}
