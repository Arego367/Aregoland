//! Attacks on the live line's inbound receipts (4931f, `core/src/cards/app/rx_in.rs`).
//! A receipt settles only on its own line's key (replayed: the same id on
//! another line keeps its alarm); a `msg_ack` claims the spread only with
//! exactly `true` (forged `"true"`, `1`, a bare list say no); an ask before
//! a resend that names another inner type, a long or empty `pid` or comes
//! on a group room is no ask (forged: a group frame inside); an answer
//! without the answer's inner type settles nothing; a second spread waiter
//! never holds anything back; long frames read in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "rxin": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn a_receipt_settles_only_its_own_line() {
    let m = core();
    assert_ne!(ask(&m, "key", json!({ "room": "a:b", "id": "m" })), ask(&m, "key", json!({ "room": "a:c", "id": "m" })));
}

#[test]
fn the_spread_is_claimed_only_with_true() {
    let m = core();
    for s in [json!("true"), json!(1), json!(null)] {
        let out = ask(&m, "msgAck", json!({ "text": json!({ "ids": ["m"], "spreads": s }).to_string() }));
        assert_eq!(out["spreads"], json!(false), "{s}");
    }
    assert_eq!(ask(&m, "msgAck", json!({ "text": "[\"m\"]" }))["spreads"], json!(false));
    assert!(ask(&m, "msgAck", json!({ "text": "{\"ids\":\"m\",\"spreads\":true}" })).is_null(), "no list, no receipt");
    assert!(ask(&m, "pktAck", json!({ "text": "[]" })).is_null());
}

#[test]
fn only_a_real_ask_is_answered() {
    let m = core();
    let ask_of = |t: &str, pid: Value, room: &str| ask(&m, "haveRequest", json!({ "text": json!({ "_t": t, "pid": pid, "items": [] }).to_string(), "room": room }));
    assert!(ask_of("group_msg", json!("p"), "a:b").is_null(), "a group frame inside is no ask");
    assert!(ask_of("delivery_have_request", json!("p".repeat(65)), "a:b").is_null());
    assert!(ask_of("delivery_have_request", json!(""), "a:b").is_null());
    assert!(ask_of("delivery_have_request", json!("p"), "group-x").is_null());
    assert!(!ask_of("delivery_have_request", json!("p"), "a:b").is_null());
    assert!(ask(&m, "have", json!({ "text": "{\"_t\":\"delivery_have_request\",\"pid\":\"p\",\"have\":[\"m\"]}" })).is_null());
}

#[test]
fn a_second_waiter_holds_nothing_back() {
    let m = core();
    assert_eq!(ask(&m, "spreadFirst", json!({ "waiting": true })), json!(false));
    assert_eq!(ask(&m, "spreadFirst", json!({ "waiting": false })), json!(true));
}

#[test]
fn long_frames_read_in_bounded_time() {
    let m = core();
    let ids: Vec<Value> = (0..100_000).map(|i| json!(format!("m{i}"))).collect();
    let t0 = Instant::now();
    let out = ask(&m, "msgAck", json!({ "text": json!({ "ids": ids, "spreads": true }).to_string() }));
    assert_eq!(out["spreads"], json!(true));
    assert!(t0.elapsed() < Duration::from_secs(10), "{:?}", t0.elapsed());
}
