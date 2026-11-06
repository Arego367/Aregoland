//! Attacks on the house call manager's signal decisions (4014f,
//! `core/src/cards/house/call_signals.rs`). Any participant can flood the
//! call's room with sealed SDP/ICE no key opens, candidates for peers that
//! never come, or replays of old signals; and a peer can try to win every
//! glare. The buffers must stay bounded, old signals must die, only the two
//! signal kinds may be handed on, and glare must resolve the same way on both
//! sides.

use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

const NOW: i64 = 1_793_000_000_000;

fn ask(m: &AppModel, op: &str, args: Value) -> Result<Value, CoreError> {
    let mut q = Map::new();
    q.insert("q".into(), json!(op));
    q.insert("clock".into(), json!("0"));
    q.insert("answers".into(), json!({}));
    for (k, v) in args.as_object().unwrap() {
        q.insert(k.clone(), json!(v.to_string()));
    }
    Ok(match m.query(Card::House, json!({ "roles": q }))? {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        other => other,
    })
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// A flood of sealed signals keeps the newest 200, and none older than a minute is handed on.
#[test]
fn a_flood_of_sealed_signals_stays_bounded() {
    let m = model();
    let mut pending = json!([]);
    let t = Instant::now();
    for i in 0..1000 {
        pending = ask(&m, "sealedSignalBuffer", json!({ "pending": pending, "msg": { "type": "space_call_ice", "i": i }, "now": NOW + i })).unwrap();
    }
    assert!(t.elapsed() < Duration::from_secs(60), "took {:?}", t.elapsed());
    let list = pending.as_array().unwrap();
    assert_eq!(list.len(), 200);
    assert_eq!(list[0]["msg"]["i"], json!(800));
    // A replay a minute later is dead.
    let out = ask(&m, "sealedSignalFlush", json!({ "pending": pending, "now": NOW + 1000 + 60_000 })).unwrap();
    assert!(out.as_array().unwrap().len() < 200);
    let out = ask(&m, "sealedSignalFlush", json!({ "pending": pending, "now": NOW + 1000 + 120_000 })).unwrap();
    assert_eq!(out, json!([]));
}

/// Only an SDP and an ICE are handed on; any other kind a peer slips in is dropped.
#[test]
fn only_the_two_signal_kinds_pass() {
    let m = model();
    let kinds = ["space_call_sdp", "space_call_ice", "space_call_kick", "space_call_mute", "SPACE_CALL_SDP", "space_call_sdp ", "auth"];
    let pending: Vec<Value> = kinds.iter().map(|k| json!({ "msg": { "type": k }, "at": NOW })).collect();
    let out = ask(&m, "sealedSignalFlush", json!({ "pending": pending, "now": NOW })).unwrap();
    let routes: Vec<&str> = out.as_array().unwrap().iter().map(|o| o["route"].as_str().unwrap()).collect();
    assert_eq!(routes, vec!["sdp", "ice"]);
}

/// Candidates for peers that never come: 64 peers, 64 each.
#[test]
fn early_candidates_stay_bounded() {
    let m = model();
    let mut early = json!([]);
    for i in 0..100 {
        early = ask(&m, "earlyIceAdd", json!({ "early": early, "peerId": format!("p{i}"), "candidate": { "c": i } })).unwrap();
    }
    assert_eq!(early.as_array().unwrap().len(), 64);
    for i in 0..100 {
        early = ask(&m, "earlyIceAdd", json!({ "early": early, "peerId": "p0", "candidate": { "c": i } })).unwrap();
    }
    assert_eq!(early[0][1].as_array().unwrap().len(), 64);
}

/// Glare resolves the same way on both sides: exactly one rolls back.
#[test]
fn glare_has_exactly_one_polite_side() {
    let m = model();
    for (a, b) in [("a1", "b1"), ("b1", "a1"), ("x", "xy"), ("Z", "a"), ("ä", "z")] {
        let one = ask(&m, "renegotiationPlan", json!({ "myDeviceId": a, "peerId": b, "signalingState": "have-local-offer" })).unwrap();
        let two = ask(&m, "renegotiationPlan", json!({ "myDeviceId": b, "peerId": a, "signalingState": "have-local-offer" })).unwrap();
        let mut both = [one.as_str().unwrap(), two.as_str().unwrap()];
        both.sort();
        assert_eq!(both, ["ignore", "rollback"], "{a} {b}");
    }
    // An answer to an offer we never made is dropped.
    assert_eq!(ask(&m, "sdpAnswerPlan", json!({ "peer": { "signalingState": "stable" } })).unwrap(), json!("drop"));
    assert_eq!(ask(&m, "sdpAnswerPlan", json!({ "peer": null })).unwrap(), json!("drop"));
}
