//! The house cloud's API rules against the web app's vectors (house-api.json,
//! 3835ct card 10; writer `scripts/native-shared/vectors/house-api.ts`,
//! written before the web ran them on the core): every case's core call on
//! the store texts it ran on (`snapshots[at]`) — the answer as the web's
//! `JSON.stringify` gave it. The index writes, broadcasts, adapters and room
//! gates are the web's; the web run through the adapter holds them to the
//! same file.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-api.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The questions that answer a bare text (the web stringifies it once more).
const BARE: [&str; 2] = ["storageKey", "moveCheck"];

/// The web's `JSON.stringify(ret)` from the core's answer.
fn ret(q: &str, v: Value) -> String {
    match v {
        Value::String(t) if !BARE.contains(&q) => t,
        other => other.to_string(),
    }
}

#[test]
fn every_case_on_its_store() {
    let v = vectors();
    let store = Arc::new(MemoryStore::default());
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(v["now"].as_i64().unwrap()) });
    let cases = v["cases"].as_array().unwrap();
    assert!(cases.len() > 90, "the file holds the cases");
    let mut at = usize::MAX;
    for c in cases {
        let want = c["at"].as_u64().unwrap() as usize;
        if want != at {
            for (name, text) in v["snapshots"][want].as_object().unwrap() {
                let key = LocalKey::known(name).unwrap();
                match text.as_str() {
                    Some(t) => store.put(&key, t.as_bytes()).unwrap(),
                    None => store.remove(&key).unwrap(),
                }
            }
            at = want;
        }
        let q = c["call"]["q"].as_str().unwrap().to_string();
        let got = m.query(Card::Cloud, json!({ "houseApi": c["call"] })).unwrap_or_else(|e| panic!("{}: {e:?}", c["name"]));
        assert_eq!(Value::String(ret(&q, got)), c["ret"], "{}", c["name"]);
    }
}
