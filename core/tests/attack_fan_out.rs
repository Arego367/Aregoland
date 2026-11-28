//! Attacks on the call fan-out (4932f, `core/src/cards/app/fan_out.rs`). A
//! peer's late or forged signal for a room without a call — its hangup,
//! answer, ring confirmation or acceptance — never opens a call here; once a
//! winner stands, no other target's state changes the call (first answer
//! wins, the others are hung up and only the winner's room stays reported);
//! a second answer never takes over; a start never runs twice or without
//! both device ids; the trail never claims an end for an idle chat; a long
//! list of targets is decided in bounded time; malformed questions are
//! refused, never a panic.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn try_ask(m: &AppModel, q: &str, a: Value) -> Result<Value, String> {
    m.query(Card::App, json!({ "fanout": { "q": q, "a": a.to_string() } })).map_err(|e| e.to_string())
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    try_ask(m, q, a).unwrap()
}

#[test]
fn a_late_signal_never_opens_a_call() {
    let m = core();
    for a in ["hangup", "answer", "ringing", "accepted"] {
        assert_eq!(ask(&m, "opens", json!({ "action": a })), json!(false), "{a}");
    }
    for a in ["offer", "ice", "reoffer"] {
        assert_eq!(ask(&m, "opens", json!({ "action": a })), json!(true), "{a}");
    }
}

#[test]
fn first_answer_wins_and_stays() {
    let m = core();
    let rows = json!([{ "room": "r1", "state": "ringing" }, { "room": "r2", "state": "active" }, { "room": "r3", "state": "connecting" }]);
    assert_eq!(ask(&m, "recompute", json!({ "primary": null, "rows": rows, "last": "ringing" })), json!({ "v": "promote", "room": "r2" }), "the first in order that left the ring");
    // With a winner, another target's answer changes nothing: the winner's state is the call.
    let after = json!([{ "room": "r2", "state": "active" }, { "room": "r3", "state": "active" }]);
    let plan = ask(&m, "recompute", json!({ "primary": "r2", "rows": after, "last": "active" }));
    assert_eq!(plan["v"], json!("primary"));
    assert_eq!(plan["state"], json!("active"));
    let gone = ask(&m, "recompute", json!({ "primary": "r2", "rows": [{ "room": "r3", "state": "active" }], "last": "active" }));
    assert_eq!(gone, json!({ "v": "primary", "state": "idle", "own": true, "idle": true }), "the winner gone ends the call, a loser cannot take over");
    assert_eq!(ask(&m, "others", json!({ "winner": "r2", "rooms": ["r1", "r2", "r3"] })), json!(["r1", "r3"]));
    assert_eq!(ask(&m, "rooms", json!({ "primary": "r2", "rooms": ["r1", "r2", "r3"] })), json!(["r2"]));
}

#[test]
fn a_start_never_runs_twice_or_without_ids() {
    let m = core();
    assert_eq!(ask(&m, "start", json!({ "count": 1, "local": "a", "peer": "b", "rooms": ["x"] })), json!({ "v": "running" }));
    for (l, p) in [(json!(null), json!("b")), (json!("a"), json!("")), (json!(""), json!(null))] {
        assert_eq!(ask(&m, "start", json!({ "count": 0, "local": l, "peer": p, "rooms": ["x"] })), json!({ "v": "noIds" }));
    }
    assert_eq!(ask(&m, "start", json!({ "count": 0, "local": "a", "peer": "b", "rooms": ["x", "y"] })), json!({ "v": "go", "shown": "x", "share": true }));
    assert_eq!(ask(&m, "media", json!({ "index": 0, "present": true, "shared": true })), json!("original"));
    assert_eq!(ask(&m, "media", json!({ "index": 1, "present": true, "shared": true })), json!("clone"), "only the first takes the shared stream");
}

#[test]
fn the_trail_never_claims_an_end_for_an_idle_chat() {
    let m = core();
    assert_eq!(ask(&m, "ownEnd", json!({ "last": "idle", "count": 0 })), json!(false));
    assert_eq!(ask(&m, "ownEnd", json!({ "last": "idle", "count": 1 })), json!(true));
    assert_eq!(ask(&m, "ownEnd", json!({ "last": "ringing", "count": 0 })), json!(true));
}

#[test]
fn many_targets_are_decided_in_bounded_time() {
    let m = core();
    let rows: Vec<Value> = (0..20_000).map(|i| json!({ "room": format!("r{i}"), "state": if i == 19_999 { "active" } else { "ringing" } })).collect();
    let t = Instant::now();
    assert_eq!(ask(&m, "recompute", json!({ "primary": null, "rows": rows, "last": "ringing" }))["room"], json!("r19999"));
    assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
}

#[test]
fn malformed_questions_are_refused() {
    let m = core();
    for (q, a) in [("recompute", json!({ "primary": null })), ("others", json!({ "winner": "x" })), ("ringing", json!({ "flags": {} })), ("start", json!({ "count": 0, "local": "a", "peer": "b" })), ("nope", json!({}))] {
        assert!(try_ask(&m, q, a.clone()).is_err(), "{q} {a}");
    }
    assert!(m.query(Card::App, json!({ "fanout": { "q": "opens", "a": "[]" } })).is_err());
    assert!(m.query(Card::App, json!({ "fanout": { "q": "opens", "a": "{}", "x": 1 } })).is_err());
}
