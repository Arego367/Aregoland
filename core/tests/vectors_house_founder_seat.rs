//! Card 6's founder seat against the web app's vectors (house-founder-seat.json,
//! 4010aa; writer `scripts/native-shared/vectors/house-founder-seat.ts`,
//! written before the web ran it on the core). Each case runs its one op with
//! the web's arguments; the houses the case lists as dead answer `dead`. The
//! answer is the web's, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-founder-seat.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn house_founder_seat_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 30, "house-founder-seat.json: {} cases", cases.len());
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let dead: Vec<String> = c["dead"].as_array().unwrap().iter().map(|d| d.to_string()).collect();
        let mut answers = Map::new();
        let got = loop {
            let mut q: Map<String, Value> = c["args"].as_object().unwrap().clone();
            q.insert("q".into(), c["fn"].clone());
            q.insert("clock".into(), json!("0"));
            q.insert("answers".into(), Value::Object(answers.clone()));
            let v = m.query(Card::House, json!({ "roles": q })).unwrap_or_else(|e| panic!("{name}: {e:?}"));
            let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { break v };
            for n in need.as_array().unwrap() {
                assert_eq!(n["fn"], "dead", "{name}: unexpected need");
                answers.insert(n["key"].as_str().unwrap().to_string(), json!(dead.iter().any(|d| d == n["args"][0].as_str().unwrap())));
            }
        };
        assert_eq!(got, c["ret"], "{name}: answer");
    }
}
