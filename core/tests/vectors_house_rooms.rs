//! Card 6's rooms against the web app's vectors (house-rooms.json, 4013a;
//! writer `scripts/native-shared/vectors/house-rooms.ts`, written before the
//! web ran them on the core): every case replays through the JSON face the
//! way the adapters in `room-tree.ts`, `room-membership.ts`, `room-id.ts` and
//! `group-member-rooms.ts` call it and gives the same answer, byte for byte —
//! the tree, the parent check, the masks, who sees a room, which id is a
//! group room, a group's pair rooms.

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};
use std::sync::Arc;

fn model() -> AppModel {
    let cx = Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) };
    AppModel::new(cx)
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-rooms.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// The part a web function's adapter asks.
fn part(f: &str) -> &'static str {
    match f {
        "isGroupRoomId" | "isBoundGroupId" | "boundGroupBody" | "isLegacyFamilyGroupId" => "ids",
        _ => "sync",
    }
}

/// One case through the core, its answer as the writer wrote the web's.
pub fn replay(m: &AppModel, c: &Value) -> Value {
    let f = c["fn"].as_str().unwrap();
    let mut q: Map<String, Value> = c["args"].as_object().unwrap().clone();
    q.insert("q".into(), json!(f));
    match m.query(Card::House, json!({ part(f): q })) {
        Ok(Value::String(t)) => Value::String(t),
        Ok(Value::Bool(b)) => Value::String(b.to_string()),
        Ok(Value::Null) => Value::Null,
        Ok(v) => panic!("{f}: unexpected answer {v}"),
        Err(CoreError::Refused("people-type-error")) => json!("throws TypeError"),
        Err(e) => panic!("{f}: {e}"),
    }
}

#[test]
fn house_rooms_vectors() {
    let doc = vectors();
    let m = model();
    let cases = doc["cases"].as_array().unwrap();
    for c in cases {
        assert_eq!(replay(&m, c), c["ret"], "{c}");
    }
    assert!(cases.len() > 1500, "only {} cases", cases.len());
}
