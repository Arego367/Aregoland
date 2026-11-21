//! Attacks on card 10's Nest upload flow (5200f,
//! `core/src/cards/cloud/nest_upload.rs`): a Nest that does not say it keeps
//! content sealed, an upload without the rest key, a resume of another
//! content, a done answer whose meta names another sealed hash, a finish
//! that confirms another content, a verify poll that never ends in a
//! verdict, a held proof without its fields, a meta of the wrong form, and a
//! piece bitmap read past its end. Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestUpload": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

#[test]
fn nothing_goes_to_a_nest_that_does_not_seal_or_without_the_key() {
    for rest in ["no", "unknown", "maybe", ""] {
        assert_ne!(q(json!({ "q": "restGate", "rest": rest, "keys": true, "uploadId": t(Value::Null) })), Value::Null, "{rest}");
    }
    assert_eq!(q(json!({ "q": "restGate", "rest": "yes", "keys": false, "uploadId": t(json!("u")) }))["why"], "no_rest_key");
    assert_eq!(q(json!({ "q": "restGate", "rest": "yes", "keys": true, "uploadId": t(Value::Null) })), Value::Null);
}

#[test]
fn a_resume_counts_only_open_and_of_this_content() {
    let k = |state: &str, addr: &str| q(json!({ "q": "resumeKeep", "st": t(json!({ "state": state })), "body": t(json!({ "addr": addr })), "addr": "A" }));
    assert_eq!(k("open", "A"), true);
    assert_eq!(k("open", "B"), false);
    assert_eq!(k("done", "A"), false);
}

#[test]
fn a_sealed_hash_is_trusted_only_from_its_own_meta() {
    let d = |m: Value, ct: Value| q(json!({ "q": "doneTrust", "m": t(m), "hash": "H", "bodyCt": t(ct) }));
    assert_eq!(d(json!({ "hash": "H", "ctHash": "C" }), json!("C")), true);
    assert_eq!(d(json!({ "hash": "H", "ctHash": "C" }), json!("D")), false);
    assert_eq!(d(json!({ "hash": "X", "ctHash": "C" }), json!("C")), false);
    assert_eq!(d(Value::Null, Value::Null), false);
}

#[test]
fn a_finish_counts_only_for_this_content() {
    let f = |status: u32, body: Value| q(json!({ "q": "finishAnswer", "status": status, "ok": (200..300).contains(&status), "body": t(body), "addr": "A", "ctHash": "C", "uploadId": t(json!("u")) }));
    assert_eq!(f(200, json!({ "addr": "A", "ctHash": "C" }))["outcome"]["kind"], "ok");
    assert_eq!(f(200, json!({ "addr": "A", "ctHash": "X" }))["outcome"]["kind"], "interrupted");
    assert_eq!(f(200, json!({ "addr": "B", "ctHash": "C" }))["outcome"]["kind"], "interrupted");
    assert_eq!(f(409, json!({ "error": "hash_mismatch" }))["outcome"]["kind"], "rejected");
    assert_eq!(f(409, json!({}))["outcome"]["uploadId"], "u");
}

#[test]
fn the_verify_poll_ends_on_every_answer_but_verifying() {
    let v = |ok: bool, body: Value| q(json!({ "q": "verifyAnswer", "status": if ok { 200 } else { 500 }, "ok": ok, "body": t(body), "uploadId": t(json!("u")), "ctHash": t(json!("C")) }))["do"].clone();
    assert_eq!(v(true, json!({ "state": "verifying" })), "continue");
    for body in [json!({}), json!({ "state": "x" }), Value::Null, json!({ "state": "verifying ", "error": "y" })] {
        assert_ne!(v(true, body.clone()), "continue", "{body}");
    }
    assert_eq!(v(false, json!({ "state": "verifying" })), "end");
}

#[test]
fn a_held_proof_needs_its_fields() {
    let h = |ok: bool, body: Value| q(json!({ "q": "heldV2", "ok": ok, "body": t(body) }));
    assert_eq!(h(true, json!({ "held": true, "proof": "p" })), true);
    assert_eq!(h(true, json!({ "held": "true", "proof": "p" })), false);
    assert_eq!(h(true, json!({ "held": true })), false);
    assert_eq!(h(false, json!({ "held": true, "proof": "p" })), false);
    assert_eq!(q(json!({ "q": "heldWay", "ctHash": true, "rest": false })), "legacy");
}

#[test]
fn a_meta_of_the_wrong_form_is_no_meta() {
    let h = "ab".repeat(32);
    let ok = |m: Value| q(json!({ "q": "metaOk", "m": t(m) }));
    assert_eq!(ok(json!({ "hash": h, "ctHash": h })), true);
    assert_eq!(ok(json!({ "hash": h.to_uppercase(), "ctHash": h })), false);
    assert_eq!(ok(json!([h, h])), false);
    assert_eq!(ok(json!({ "hash": h, "ctHash": 5 })), false);
}

#[test]
fn a_bitmap_past_its_end_holds_nothing() {
    let held = |have: Value, idx: u32| q(json!({ "q": "pieceHeld", "have": t(have), "idx": idx }));
    assert_eq!(held(json!([1]), 0), true);
    assert_eq!(held(json!([1]), 1), false);
    assert_eq!(held(json!([255]), 8), false);
    assert_eq!(held(json!([]), 0), false);
}
