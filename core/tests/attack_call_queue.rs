//! Attacks on the outgoing call-signal queue (4932s, `core/src/cards/app/call_queue.rs`).
//! A line that keeps refusing never loses a signal (the head stays) and is
//! never hammered — the flush comes again only after 400 ms and never once
//! the call is idle or ended; two flushes never run at once (the double send
//! of 750); a resend never queues what is queued; after the ring the kept own
//! candidates never grow past 64, whatever a peer's ICE gathering sends;
//! malformed questions are refused, never a panic.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "callqueue": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

#[test]
fn a_refusing_line_keeps_the_signal_and_is_not_hammered() {
    let m = core();
    for ok in [json!(false), json!(null), json!(0), json!("")] {
        assert_eq!(ask(&m, "sent", json!({ "ok": ok })), json!(false), "{ok}: the head stays");
    }
    assert_eq!(ask(&m, "retry", json!({ "left": 1, "state": "active" })), json!(400));
    for s in ["idle", "ended"] {
        assert_eq!(ask(&m, "retry", json!({ "left": 5, "state": s })), json!(null), "{s}: no retry");
    }
    assert_eq!(ask(&m, "retry", json!({ "left": 0, "state": "active" })), json!(null), "nothing left");
}

#[test]
fn never_two_flushes_at_once() {
    let m = core();
    assert_eq!(ask(&m, "flushGo", json!({ "flushing": true, "canSend": true })), json!(false));
    assert_eq!(ask(&m, "flushGo", json!({ "flushing": false, "canSend": false })), json!(false));
    assert_eq!(ask(&m, "flushGo", json!({ "flushing": false, "canSend": true })), json!(true));
}

#[test]
fn a_resend_never_queues_twice() {
    let m = core();
    assert_eq!(ask(&m, "resend", json!({ "held": true, "heldQueued": true, "iceQueued": [true, false, true, false] })), json!({ "held": false, "ice": [1, 3] }));
    assert_eq!(ask(&m, "resend", json!({ "held": false, "heldQueued": false, "iceQueued": [false] })), json!({ "held": false, "ice": [] }), "no held signal, nothing at all");
}

#[test]
fn kept_candidates_never_grow_past_64_after_the_ring() {
    let m = core();
    for (caller, list) in [(true, "ringing"), (false, "answer")] {
        let mut n = 0.0;
        loop {
            let a = if caller { json!({ "state": "active", "caller": true, "ringing": n, "answer": 0 }) } else { json!({ "state": "active", "caller": false, "ringing": 0, "answer": n }) };
            if ask(&m, "keepIce", a) != json!(list) {
                break;
            }
            n += 1.0;
            assert!(n <= 64.0, "{list} grows without end");
        }
        assert_eq!(n, 64.0, "{list}");
    }
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [("retry", json!({ "state": "active" })), ("resend", json!({ "held": true })), ("keepIce", json!({ "state": "active", "caller": true })), ("nope", json!({}))] {
        assert!(try_ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "callqueue": { "q": "flushGo", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "callqueue": { "q": "flushGo", "a": "{}", "x": 1 } })).is_err());
}
