//! Attacks on how a house channel catches up (4929c, card App part
//! `gossip`). A frame from the relay carries a sketch the size of the relay's
//! ceiling, or one in capitals, or one cut mid-fingerprint, to make the
//! answering device compute a set from it; a bound of a megabyte tries to be
//! compared against every message; an asker claims a batch of exactly the cap
//! to be told „no more" while more lies beyond. None of that may hold.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &mut AppModel, q: &str, a: Value) -> Value {
    let t = m.query(Card::App, json!({ "gossip": { "q": q, "a": a.to_string() } })).unwrap();
    serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap()["v"].clone()
}

fn history(n: usize) -> Vec<Value> {
    (0..n).map(|i| json!({ "id": format!("m{i}"), "timestamp": format!("2026-10-01T00:{:02}:{:02}.000Z", i / 60, i % 60) })).collect()
}

#[test]
fn a_sketch_past_the_cap_is_no_sketch_and_is_not_even_read() {
    let mut m = rig();
    let caps = m.query(Card::App, json!({ "gossip": { "q": "caps", "a": "{}" } })).unwrap();
    assert_eq!(caps["have"], 12_000, "1000 fingerprints of 12 characters");
    // The adapter sends a longer text by its length only; the core refuses it.
    assert_eq!(ask(&mut m, "parseHave", json!({ "raw": { "len": 100 * 1024 * 1024 } })), Value::Null);
    assert_eq!(ask(&mut m, "parseHave", json!({ "raw": { "s": "0".repeat(12_012) } })), Value::Null, "past the cap even when carried");
}

#[test]
fn a_sketch_of_another_shape_is_no_sketch() {
    let mut m = rig();
    for s in ["0123456789AB", "0123456789a", "0123456789ag", "0123456789ab 123456789ab"] {
        assert_eq!(ask(&mut m, "parseHave", json!({ "raw": { "s": s } })), Value::Null, "{s}");
    }
    assert_eq!(ask(&mut m, "parseHave", json!({ "raw": { "s": "" } })), json!([]), "the empty sketch says: I have nothing");
}

#[test]
fn a_bound_that_is_no_time_is_no_bound() {
    let mut m = rig();
    assert_eq!(ask(&mut m, "parseWant", json!({ "raw": { "s": "x".repeat(41) } })), Value::Null);
    assert_eq!(ask(&mut m, "parseWant", json!({ "raw": { "len": 1 << 20 } })), Value::Null);
    assert_eq!(ask(&mut m, "parseWant", json!({ "raw": {} })), Value::Null);
}

#[test]
fn more_beyond_the_batch_is_never_hidden_and_never_invented() {
    let mut m = rig();
    let mine = history(51);
    let a = ask(&mut m, "answer", json!({ "mine": mine, "have": [], "wantFrom": null, "max": 50 }));
    assert_eq!(a["send"].as_array().unwrap().len(), 50);
    assert_eq!(a["beyond"], true, "one more lies beyond the batch");
    assert_eq!(a["send"][0], 1, "the oldest falls away, the newest stay");
    let exact = ask(&mut m, "answer", json!({ "mine": history(50), "have": [], "wantFrom": null, "max": 50 }));
    assert_eq!(exact["beyond"], false, "a full batch is not a claim of more");
    // What the asker holds is never sent again.
    let fps: Vec<Value> = history(51).iter().map(|h| ask(&mut m, "fp", json!({ "id": h["id"] }))).collect();
    let none = ask(&mut m, "answer", json!({ "mine": mine, "have": fps, "wantFrom": null, "max": 50 }));
    assert_eq!(none, json!({ "send": [], "beyond": false }));
}
