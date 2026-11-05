//! A room task's attachment record rules against the web app's vectors
//! (house-room-attachments.json, 4013d; writer
//! `scripts/native-shared/vectors/house-room-attachments.ts`, written before
//! the web ran them on the core). Every case is one function with its
//! arguments; the core must give the same answer, or throw where the web threw.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-attachments.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn house_room_attachments_vectors() {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    let m = AppModel::new(cx);
    let doc = doc();
    let cases = doc["cases"].as_array().unwrap();
    for (i, c) in cases.iter().enumerate() {
        let mut q = Map::new();
        q.insert("q".into(), c["fn"].clone());
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), json!({}));
        for (k, v) in c["args"].as_object().unwrap() {
            q.insert(k.clone(), v.clone());
        }
        let got = match m.query(Card::House, json!({ "roles": q })) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("case {i}: {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("case {i} ({}): {e}", c["fn"]),
        };
        assert_eq!(got, c["ret"], "house-room-attachments case {i} ({} {})", c["fn"], Value::Object(c["args"].as_object().unwrap().clone()));
    }
    assert!(cases.len() >= 450, "{} cases", cases.len());
}
