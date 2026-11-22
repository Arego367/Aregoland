//! Attacks on card 10's Nest recovery flow (5200h,
//! `core/src/cards/cloud/nest_recovery.rs`): a memo saved though no Nest took
//! the vault, a memo dropped while a Nest still holds it, a health read
//! „current" without a proof or its fingerprint, a silent refresh that runs
//! without a proof, a recovery from an address of another scheme, a vault
//! of the wrong form taken, and a vault that does not open counted as found.
//! Each asserts the safe outcome.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn q(a: Value) -> Value {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    match m.query(Card::Cloud, json!({ "nestRecovery": a })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    }
}

fn t(v: Value) -> Value {
    Value::String(v.to_string())
}

#[test]
fn the_memo_only_when_a_nest_took_it_and_goes_only_when_all_dropped() {
    let s = q(json!({ "q": "depositSort", "answers": t(json!([["a", "failed"], ["b", "other_proof"], ["c", "weird"]])) }));
    assert_eq!((s["save"].clone(), s["ok"].clone(), s["failed"].clone()), (json!(false), json!(false), json!(["a", "c"])));
    assert_eq!(q(json!({ "q": "dropDone", "failed": 1 })), false);
    assert_eq!(q(json!({ "q": "depositEmpty", "vault": true, "urls": 0 })), true);
}

#[test]
fn current_needs_both_fingerprints() {
    let c = |proof: bool, pfp: Value, spfp: Value| q(json!({ "q": "current", "vault": true, "vaultFp": t(json!("v")), "stateFp": t(json!("v")), "proof": proof, "proofFp": t(pfp), "stateProofFp": t(spfp) }));
    assert_eq!(c(true, json!("p"), json!("p")), true);
    assert_eq!(c(false, Value::Null, Value::Null), false);
    assert_eq!(c(true, json!(""), json!("")), false);
    assert_eq!(c(true, json!("p"), json!("q")), false);
    assert_eq!(q(json!({ "q": "current", "vault": false, "vaultFp": t(Value::Null), "stateFp": t(Value::Null), "proof": true, "proofFp": t(json!("p")), "stateProofFp": t(json!("p")) })), false);
}

#[test]
fn no_silent_refresh_without_a_proof() {
    for current in [None, Some(false), Some(true)] {
        let mut a = json!({ "q": "refreshDue", "state": true, "proof": false });
        if let Some(c) = current { a["current"] = json!(c); }
        assert_eq!(q(a), "no");
    }
    assert_eq!(q(json!({ "q": "healthPre", "state": true, "current": false, "urls": 3 })), "stale");
}

#[test]
fn a_recovery_only_from_a_web_address_and_an_opened_vault() {
    for url in ["ftp://n", "javascript:x", "n:80", "//n", " "] {
        assert_eq!(q(json!({ "q": "recoverBase", "url": url })), Value::Null, "{url}");
    }
    assert_eq!(q(json!({ "q": "recoverBase", "url": " HtTpS://n/// " })), json!("HtTpS://n"));
    for p in [json!({ "sealed": ["x"] }), json!([]), json!("sealed")] {
        assert_eq!(q(json!({ "q": "recoverPayload", "payload": t(p.clone()) }))["status"], "no_vault", "{p}");
    }
    assert_eq!(q(json!({ "q": "recoverOpened", "opened": false, "storedAt": t(json!("x")) }))["status"], "denied");
    assert_eq!(q(json!({ "q": "recoverAnswer", "status": 403, "ok": false })), "unreachable");
}
