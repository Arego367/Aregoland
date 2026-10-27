//! The house cloud's member→bridge relay rules against the web app's vectors
//! (house-relay.json, 3835dg card 10; writer
//! `scripts/native-shared/vectors/house-relay.ts`, written before the web ran
//! them on the core): every case's core call, on the store texts the web ran
//! the folder and slot cases on, with each bridge case's delegation choice —
//! the answer as the web's `JSON.stringify` gave it. The streams, timers and
//! room gates are the web's; the web run through the adapter holds them to
//! the same file.

use std::sync::Arc;

use aregoland_core::doors::families::AREGOLAND_SPACE_DELEGATION_;
use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-relay.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The queries whose answer is already the JSON text the web stringified.
const TEXT: [&str; 4] = ["folders", "downloadRooms", "slots", "message"];

/// The web's `JSON.stringify(ret)` from the core's answer.
fn ret(q: &str, v: Value) -> String {
    match v {
        Value::String(t) if TEXT.contains(&q) => t,
        other => other.to_string(),
    }
}

#[test]
fn every_case_on_the_core() {
    let v = vectors();
    let store = Arc::new(MemoryStore::default());
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(v["now"].as_i64().unwrap()) });
    for (name, text) in v["stores"].as_object().unwrap() {
        if let Some(t) = text.as_str() {
            store.put(&LocalKey::known(name).unwrap(), t.as_bytes()).unwrap();
        }
    }
    let policy = AREGOLAND_SPACE_DELEGATION_.key(v["space"].as_str().unwrap());
    let cases = v["cases"].as_array().unwrap();
    assert!(cases.len() > 100, "the file holds the cases");
    for c in cases {
        if let Some(p) = c.get("policy") {
            match p.as_str() {
                Some(t) => store.put(&policy, t.as_bytes()).unwrap(),
                None => store.remove(&policy).unwrap(),
            }
        }
        let q = c["call"]["q"].as_str().unwrap().to_string();
        let got = m.query(Card::Cloud, json!({ "houseRelay": c["call"] })).unwrap_or_else(|e| panic!("{}: {e:?}", c["name"]));
        assert_eq!(Value::String(ret(&q, got)), c["ret"], "{}", c["name"]);
    }
}
