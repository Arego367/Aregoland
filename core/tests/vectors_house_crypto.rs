//! The house cloud's crypto rules against the web app's vectors
//! (house-crypto.json, 3835dp card 10; writer
//! `scripts/native-shared/vectors/house-crypto.ts`, written before the web ran
//! them on the core): the binding texts, the body forms and open paths, the
//! plaintext sizes, the stored name forms read and written, and a folder's
//! chain on the house index's folder pot (`folders`). The sealing is
//! WebCrypto's on the web; the web run through the adapter holds it to the
//! same file.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-crypto.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The questions that answer a bare text (the web stringifies it once more).
const BARE: [&str; 2] = ["aad", "openPath"];

fn ret(q: &str, v: Value) -> String {
    match v {
        Value::String(t) if !BARE.contains(&q) => t,
        other => other.to_string(),
    }
}

#[test]
fn every_case_on_the_core() {
    let v = vectors();
    let store = Arc::new(MemoryStore::default());
    let m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(v["now"].as_i64().unwrap()) });
    store.put(&LocalKey::known("aregoland_space_index_folders").unwrap(), v["folders"].as_str().unwrap().as_bytes()).unwrap();
    let cases = v["cases"].as_array().unwrap();
    assert!(cases.len() > 150, "the file holds the cases");
    for c in cases {
        let q = c["call"]["q"].as_str().unwrap().to_string();
        let got = m.query(Card::Cloud, json!({ "houseCrypto": c["call"] })).unwrap_or_else(|e| panic!("{}: {e:?}", c["name"]));
        assert_eq!(Value::String(ret(&q, got)), c["ret"], "{}", c["name"]);
    }
}
