//! The folder sync's plan against its expectation table (cloud-folder-sync.json,
//! 4236 card 10 10.61; writer `scripts/native-shared/vectors/cloud-folder-sync.ts`).
//! There is no older web behaviour: every case's `want` was written by hand
//! from the CEO's rules (4225af), and the core must answer exactly that —
//! natively here, through the wasm in the writer's `check`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cloud-folder-sync.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn same(got: &str, want: &str) -> bool {
    let a: Value = serde_json::from_str(got).unwrap();
    let b: Value = serde_json::from_str(want).unwrap();
    a == b
}

fn run(q: &str, list: &str) -> usize {
    let m = model();
    let v = doc();
    let cases = v[list].as_array().unwrap();
    assert!(!cases.is_empty(), "{list}: no cases");
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let want = c["want"].as_str().unwrap();
        let got = m.query(Card::Cloud, json!({ "folderSync": { "q": q, "input": c["input"] } }));
        if want == "throws" {
            assert!(got.is_err(), "{name}: the core answered {got:?}, the table says it refuses");
            continue;
        }
        let got = got.unwrap_or_else(|e| panic!("{name}: the core refused: {e:?}"));
        let got = got.as_str().unwrap_or_else(|| panic!("{name}: not a text: {got}"));
        assert!(same(got, want), "{name}: core {got}, table {want}");
        // The committed answer is the core's too (the writer ran the wasm).
        assert!(same(got, c["ret"].as_str().unwrap()), "{name}: the committed answer differs");
    }
    cases.len()
}

#[test]
fn every_plan_is_the_tables() {
    assert!(run("plan", "plans") >= 30);
}

#[test]
fn every_hash_list_is_the_tables() {
    assert!(run("needsHash", "hashes") >= 8);
}
