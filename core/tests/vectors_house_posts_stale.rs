//! Card 6's posts on a not-newer sync against the web's vectors
//! (house-posts-stale.json, 4009bc; writer
//! `scripts/native-shared/vectors/house-posts-stale.ts`, written before the
//! web ran them on the core): every case replays through the JSON face the
//! way the adapter calls it and gives the same answer byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-posts-stale.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

#[test]
fn house_posts_stale_vectors() {
    let doc = vectors();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 25, "{} cases", cases.len());
    let mut bad = Vec::new();
    for c in cases {
        let store = Arc::new(MemoryStore::default());
        let mut m = AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) });
        let op = c["op"].as_str().unwrap();
        let names: &[&str] = if op == "ownPostsMissingIn" { &["local", "incoming", "me", "deleted"] } else { &["local", "incoming", "deleted"] };
        let mut q = Map::new();
        q.insert("q".into(), json!(op));
        for (name, a) in names.iter().zip(c["args"].as_array().unwrap()) {
            if !a.is_null() {
                q.insert((*name).into(), a.clone());
            }
        }
        let got = match m.query(Card::House, json!({ "sync": q })) {
            Ok(v) if v.get("need").is_some() => panic!("{}: asked {v}", c["name"]),
            Ok(v) => v,
            Err(aregoland_core::viewmodel::CoreError::Refused("people-type-error")) => json!("throws TypeError"),
            Err(e) => json!(format!("throws {e:?}")),
        };
        if got != c["ret"] {
            bad.push(format!("{}:\n  got  {got}\n  want {}", c["name"], c["ret"]));
        }
    }
    assert!(bad.is_empty(), "{} differ:\n{}", bad.len(), bad.join("\n"));
}
