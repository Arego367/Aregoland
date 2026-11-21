//! Attacks on card 10's Nest seal (4459h, `core/src/cards/cloud/nest_seal.rs`):
//! a row of another entry that opens, a carrier that lowers or poisons the try
//! counts, a plain row dressed as a tag, a plain row planted (5128), wraps of the wrong form, a cache of
//! the wrong form or of another Nest, a second R beside one that lies there,
//! a memo that never ends, retries without bound, a folder inside another.
//! Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestSeal": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

#[test]
fn only_the_row_of_this_entry() {
    let c = json!({ "pot": "P", "id": "I", "op": "upsert", "updatedAt": "u", "item": { "v": 2, "s": "x" } });
    let inner = json!({ "pot": "calendar", "id": "e1", "item": 1 });
    assert_eq!(q(json!({ "q": "openOut", "c": t(c.clone()), "inner": t(inner.clone()), "potF": "P", "idF": "OTHER" })), Value::Null);
    assert_eq!(q(json!({ "q": "openOut", "c": t(c), "inner": t(inner), "potF": "P", "idF": "I" }))["id"], json!("e1"));
    assert_eq!(q(json!({ "q": "innerOk", "inner": t(json!({ "pot": 5, "id": "e1" })) })), json!(false));
}

#[test]
fn the_carrier_only_raises_counts() {
    let c = json!({ "pot": "delivery_order", "id": "I", "op": "upsert", "updatedAt": "u", "item": { "v": 2, "s": "x", "carrier": { "attemptsBy": { "a": 1, "b": "9", "c": null } } } });
    let inner = json!({ "pot": "delivery_order", "id": "o1", "item": { "attemptsBy": { "a": 4 } } });
    let out = q(json!({ "q": "openOut", "c": t(c), "inner": t(inner), "potF": "delivery_order", "idF": "I" }));
    assert_eq!(out["item"]["attemptsBy"], json!({ "a": 4 }), "a lower count, a text, a null change nothing");
}

#[test]
fn a_tag_is_never_a_plain_row() {
    let c = json!({ "pot": "a".repeat(64), "id": "e1", "op": "upsert", "updatedAt": "u", "item": { "title": "x" } });
    assert_eq!(q(json!({ "q": "openPlan", "c": t(c) }))["do"], json!("drop"));
    assert_eq!(q(json!({ "q": "sealed", "item": t(json!({ "v": 2, "s": 5 })) })), json!(false));
}

#[test]
fn a_plain_row_is_never_taken() {
    // 5128: a host plants a contact, an appointment, a carrier order in plain.
    for pot in ["contacts", "calendar", "delivery_order"] {
        let c = json!({ "pot": pot, "id": "planted", "op": "upsert", "updatedAt": "u", "item": { "name": "x" } });
        let plan = q(json!({ "q": "openPlan", "c": t(c) }));
        assert_eq!(plan["do"], json!("drop"), "{pot}");
        assert!(plan.get("out").is_none());
    }
    let rm = json!({ "pot": "contacts", "id": "c1", "op": "remove", "updatedAt": "u", "deletedAt": 1 });
    assert_eq!(q(json!({ "q": "openPlan", "c": t(rm) }))["do"], json!("drop"), "nor a plain remove");
}

#[test]
fn wraps_and_caches_of_the_wrong_form() {
    assert_eq!(q(json!({ "q": "wraps", "body": "not json" })), Value::Null);
    assert_eq!(q(json!({ "q": "wraps", "body": t(json!({ "wraps": [{ "kid": 1, "wrapped": "w" }, { "kid": "k", "wrapped": "w" }] })) })), json!([{ "kid": "k", "wrapped": "w" }]));
    assert_eq!(q(json!({ "q": "cachedOk", "cached": t(json!("A".repeat(64))) })), json!(false), "upper-case hex is no R");
    assert_eq!(q(json!({ "q": "sealedMetas", "body": "{" })), Value::Null);
    let many: Vec<Value> = (0..9).map(|i| json!({ "addr": "a", "meta": format!("m{i}") })).collect();
    assert_eq!(q(json!({ "q": "sealedMetas", "body": t(json!({ "objects": many })) })).as_array().unwrap().len(), 5);
}

#[test]
fn never_a_second_r() {
    let d = |extra: Value| {
        let mut a = json!({ "q": "restDecide", "wraps": 2, "r": "null", "fromWrap": false, "hasKid": false, "cached": "null" });
        for (k, v) in extra.as_object().unwrap() {
            a[k] = v.clone();
        }
        q(a)
    };
    assert_eq!(d(json!({}))["do"], json!("wait"), "wraps lie there, none opens: no fresh R");
    assert_eq!(d(json!({ "wraps": 0 }))["do"], json!("create"));
    let cached = t(json!("a".repeat(64)));
    assert_eq!(d(json!({ "cached": cached.clone() }))["do"], json!("check"), "a cache is checked against the Nest first");
    assert_eq!(d(json!({ "cached": cached.clone(), "cachedOpens": false }))["do"], json!("mismatch"));
    assert_eq!(d(json!({ "cached": t(json!("nothex")) }))["do"], json!("wait"));
    let from_prev = d(json!({ "r": t(json!("R")), "fromWrap": true, "hasKid": false }));
    assert_eq!(from_prev["rewrap"], json!(true), "the current secret's wrap is laid");
}

#[test]
fn memo_and_retries_end() {
    assert_eq!(q(json!({ "q": "memoFresh", "at": 0, "now": 600_000 })), json!(false));
    assert_eq!(q(json!({ "q": "memoFresh", "at": 0, "now": 599_999 })), json!(true));
    assert_eq!(q(json!({ "q": "retry", "ok": false, "prev": 1e12 })), json!(900_000));
    assert_eq!(q(json!({ "q": "addCheck", "root": "/a/b", "folders": t(json!([{ "root": "/a", "inside": true, "holds": false }])) })), json!("nested"));
}
