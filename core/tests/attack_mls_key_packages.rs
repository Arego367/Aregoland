//! Attacks on the device's MLS key packages (4930d,
//! `core/src/cards/app/key_packages.rs`). A key package is good for one join:
//! a half once taken is gone and its public form leaves every own pool (a
//! second add on a spent half would fail the join); a peer's handshake can
//! never grow its learned pool past 32 nor push doubles or empty texts in
//! (flood); a pool or store that does not parse gives nothing instead of new
//! meaning (broken); and long input is read in bounded time (over-long).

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
    m.query(Card::App, json!({ "kp": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn a_half_is_taken_once_and_leaves_every_pool() {
    let m = core();
    let bag = json!({ "byPublic": { "P1": "S1" } }).to_string();
    let got = ask(&m, "take", json!({ "bag": bag, "public": "P1" }));
    assert_eq!(got["half"], json!("S1"));
    let after = got["bag"].as_str().unwrap().to_string();
    assert_eq!(ask(&m, "take", json!({ "bag": after, "public": "P1" }))["half"], Value::Null, "the second take finds nothing");
    let out = ask(&m, "prune", json!({ "raw": "[\"P1\",\"P2\"]", "legacy": null, "public": "P1", "others": [{ "key": "k1", "text": "[\"P1\"]" }, { "key": "k2", "text": "[\"P3\"]" }] }));
    assert_eq!(out["main"], json!("[\"P2\"]"));
    assert_eq!(out["others"], json!([{ "key": "k1", "text": "[]" }]));
    assert_eq!(ask(&m, "offer", json!({ "raw": "[\"P1\"]", "legacy": null, "main": true, "bag": after }))["pool"], json!([]), "a spent one is never offered");
}

#[test]
fn a_flood_never_grows_a_learned_pool_past_its_cap() {
    let m = core();
    let flood: Vec<String> = (0..5000).map(|i| format!("K{i}")).collect();
    let t = ask(&m, "learn", json!({ "text": null, "peer": "AC-1", "add": flood }));
    let map: Value = serde_json::from_str(t.as_str().unwrap()).unwrap();
    let kept = map["AC-1"].as_array().unwrap();
    assert_eq!(kept.len(), 32);
    assert_eq!(kept[31], json!("K4999"), "the newest are kept");
    let again = ask(&m, "learn", json!({ "text": t, "peer": "AC-1", "add": ["K4999", "", "K4999"] }));
    assert_eq!(again, Value::Null, "doubles and empties change nothing");
}

#[test]
fn a_broken_store_gives_nothing() {
    let m = core();
    for bad in ["{x", "null", "5", "true"] {
        assert_eq!(ask(&m, "takeLearned", json!({ "text": bad, "device": "AC-1" }))["kp"], Value::Null, "{bad}");
        assert_eq!(ask(&m, "offer", json!({ "raw": bad, "legacy": null, "main": false, "bag": "{}" }))["pool"], json!([]), "{bad}");
    }
    assert_eq!(ask(&m, "offer", json!({ "raw": null, "legacy": "OLD", "main": false, "bag": "{\"byPublic\":{\"OLD\":\"s\"}}" }))["pool"], json!([]), "a further identity never takes the page's old package");
    assert_eq!(ask(&m, "offer", json!({ "raw": "[]", "legacy": null, "main": true, "bag": "{}" }))["missing"], json!(8.0));
}

#[test]
fn long_input_reads_in_bounded_time() {
    let m = core();
    let big: serde_json::Map<String, Value> = (0..2000).map(|i| (format!("AC-{i}"), json!((0..32).map(|j| format!("P{i}-{j}")).collect::<Vec<_>>()))).collect();
    let text = Value::Object(big).to_string();
    let t = Instant::now();
    for _ in 0..10 {
        assert_eq!(ask(&m, "learn", json!({ "text": text, "peer": "AC-5", "add": ["P5-31"] })), Value::Null);
    }
    assert!(t.elapsed() < Duration::from_secs(20), "took {:?}", t.elapsed());
}
