//! Attacks on the direct way (4932u, `core/src/cards/app/call_direct.rs`).
//! A call never restarts its ICE more than once per call for the direct way
//! (the look is once); the callee never restarts (both restarting at once
//! would cross); a call that ended or moved to another line or call is never
//! restarted; a direct route is never disturbed; a peer that never answers
//! the restart's offer cannot hold the line — after 8 s ours steps back,
//! but only our own offer, never one that took its place; the chat-line probe
//! never holds the start longer than 300 ms; malformed questions are refused,
//! never a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "calldirect": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

#[test]
fn once_per_call_and_only_by_the_caller() {
    let m = core();
    assert_eq!(ask(&m, "look", json!({ "samePc": true, "looked": true })), json!(false), "the look is once per call");
    assert_eq!(ask(&m, "look", json!({ "samePc": false, "looked": false })), json!(false), "never on another line");
    assert_eq!(ask(&m, "afterOpen", json!({ "caller": false, "opened": true })), json!(false), "the callee never restarts");
    assert_eq!(ask(&m, "afterOpen", json!({ "caller": true, "opened": false })), json!(false), "paths refused: nothing to find");
}

#[test]
fn an_ended_or_moved_call_is_never_restarted() {
    let m = core();
    let r = |o: Value| ask(&m, "route", o);
    for (k, v) in [("samePc", json!(false)), ("sameGen", json!(false)), ("state", json!("ended")), ("state", json!("connecting"))] {
        let mut a = json!({ "samePc": true, "sameGen": true, "state": "active", "stats": true, "route": { "relayed": true } });
        a[k] = v;
        assert_eq!(r(a.clone()), json!("stop"), "{a}");
    }
    assert_eq!(r(json!({ "samePc": true, "sameGen": true, "state": "active", "stats": true, "route": { "relayed": false } })), json!("direct"), "a direct route is never disturbed");
    assert_eq!(r(json!({ "samePc": true, "sameGen": true, "state": "active", "stats": false, "route": null })), json!("nothing"));
    assert_eq!(ask(&m, "restartGo", json!({ "samePc": true, "sameGen": false })), json!(false));
}

#[test]
fn an_unanswered_restart_steps_back_only_from_our_own_offer() {
    let m = core();
    let a = |ours: bool, sig: &str, same: bool| ask(&m, "after", json!({ "samePc": true, "sameGen": true, "ours": ours, "signaling": sig, "sameSdp": same }));
    assert_eq!(a(true, "have-local-offer", true), json!("rollback"));
    assert_eq!(a(true, "have-local-offer", false), json!("read"), "a newer offer of ours took its place: it stays");
    assert_eq!(a(true, "stable", true), json!("read"), "answered");
    assert_eq!(a(false, "have-local-offer", true), json!("read"), "no own restart offer: nothing to step back from");
    assert_eq!(ask(&m, "reportMs", json!({})), json!(8000));
    assert_eq!(ask(&m, "probeMs", json!({})), json!(300));
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    assert!(try_ask(&m, "nope", json!({})).is_err());
    assert!(m.query(Card::App, json!({ "calldirect": { "q": "probeMs", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "calldirect": { "q": "probeMs", "a": "{}", "x": 1 } })).is_err());
}
