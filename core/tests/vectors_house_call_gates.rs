//! Card 6's house call screen-share gate (5202au,
//! `houseCallScreenShareAllowed` of `core/src/cards/house/call_ring.rs`)
//! against the web app's vectors (house-call-gates.json; writer
//! `scripts/native-shared/vectors/house-call-gates.ts`, written before
//! `space-call-manager.ts` asked the core): at every level the call read, the
//! capture is asked exactly when the gate lets the share through.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn allowed(m: &AppModel, level: &Value) -> Value {
    match m.query(Card::House, json!({ "roles": { "q": "houseCallScreenShareAllowed", "clock": "0", "level": level.to_string() } })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap(),
        v => panic!("no answer text: {v}"),
    }
}

#[test]
fn house_call_gates_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/house-call-gates.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let rec: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            assert_eq!(allowed(&m, &rec["level"]), rec["asked"], "{st}");
            // A refused share reports nothing; a share let through reaches the capture.
            assert_eq!(rec["errors"].as_array().unwrap().is_empty(), rec["asked"] == json!(false), "{st}");
            n += 1;
        }
    }
    assert_eq!(n, 14);
}
