//! A guardian's yes to a child's circle request and a group coming into being
//! against the web app's vectors (circle-join-request.json, 4012d; writer
//! `scripts/native-shared/vectors/circle-join-request.ts`, written before the
//! web ran them on the core). Each case is asked through the JSON face the way
//! the adapters (`group-join-approval.ts`, `group-create-request.ts`) ask it,
//! and the answer is the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-join-request.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn circle_join_request_vectors() {
    let doc = doc();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 90, "circle-join-request: {} cases", cases.len());
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let fun = c["fn"].as_str().unwrap();
        let mut q: Map<String, Value> = c["args"].as_object().unwrap().clone();
        // `random` is a Uint8Array on the web; the adapter hands it over as a list.
        q.insert("q".into(), json!(fun));
        q.insert("clock".into(), json!("0"));
        q.insert("answers".into(), json!({}));
        let got = match m.query(Card::House, json!({ "roles": q })) {
            Ok(Value::String(t)) => Value::String(t),
            Ok(Value::Null) => Value::Null,
            Ok(other) => panic!("{fun}: answer {other}"),
            Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => panic!("{fun} {}: {e:?}", c["args"]),
        };
        assert_eq!(got, c["ret"], "{fun} {}", c["args"]);
    }
}
