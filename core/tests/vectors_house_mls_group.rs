//! The house's MLS group against the web app's vectors (house-mls-group.json,
//! 4018a; writer `scripts/native-shared/vectors/house-mls-group.ts`, written
//! before the web ran them on the core). Every case replays through the JSON
//! face — the core asks nothing of the web here — and the answer is the
//! web's, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-mls-group.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// One case through the core's `roles` part; the answer as the web wrote it.
pub fn replay(c: &Value) -> Value {
    let name = c["name"].as_str().unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut q: Map<String, Value> = c["args"].as_object().unwrap().clone();
    q.insert("q".into(), json!(c["fn"]));
    q.insert("clock".into(), json!("0"));
    match m.query(Card::House, json!({ "roles": q })) {
        Ok(v) if v.get("need").is_some() => panic!("{name}: asked {v}"),
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Null) => Value::Null,
        Ok(other) => panic!("{name}: answer {other}"),
        Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
        Err(e) => panic!("{name}: {e:?}"),
    }
}

#[test]
fn house_mls_group_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 150, "house-mls-group.json: {} cases", cases.len());
    let mut wrong = Vec::new();
    for c in cases {
        let got = replay(c);
        if got != c["ret"] {
            wrong.push(format!("{}: got {} want {}", c["name"].as_str().unwrap(), got, c["ret"]));
        }
    }
    assert!(wrong.is_empty(), "{} of {} cases differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}
