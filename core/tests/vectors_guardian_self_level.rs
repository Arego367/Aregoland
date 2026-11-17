//! Card 2's self-determination level (cover 4456, piece 4456bw), against the
//! web app's vectors (guardian-self-level.json; writer
//! `scripts/native-shared/vectors/guardian-self-level.ts`, written before the
//! screens asked the core): the level, and whether one level decides itself —
//! through the part `guardianLock`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn the_self_level_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-self-level.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) });
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 10);
    for (i, step) in steps.iter().enumerate() {
        let b = match step["op"].as_str().unwrap() {
            "level" => json!({ "q": "selfLevel" }),
            "decides" => json!({ "q": "selfDeterminedLevel", "level": step["level"] }),
            other => panic!("step {i}: unknown op {other}"),
        };
        assert_eq!(m.query(Card::Account, json!({ "guardianLock": b })).unwrap(), step["ret"], "step {i} {}", step["level"]);
    }
}
