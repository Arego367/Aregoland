//! House cloud, slice a, against the web app's vectors (house-room-cloud.json,
//! 4015a; writer `scripts/native-shared/vectors/house-room-cloud.ts`, written
//! before the web ran them on the core). Every case is one function with its
//! arguments in one of the file's worlds (the stores seeded, by name): the
//! house, the room rights and the delegations are read by the core from the
//! store; what card 10 holds is answered from the same world — a record by its
//! kind and id and a house's folders from the seeded index stores, the bridges
//! from the world's `bridges`. `setRoomCloudFolder` is the plan the web saves:
//! the house after must be the one the web stored.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: i64 = 1_792_584_000_000; // 2026-10-21T12:00:00Z, the writer's clock

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-room-cloud.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn index_key(kind: &str) -> &'static str {
    match kind {
        "folder" => "aregoland_space_index_folders",
        "file" => "aregoland_space_index_files",
        "fileVersion" => "aregoland_space_index_versions",
        "fileTag" => "aregoland_space_index_tags",
        "settings" => "aregoland_space_index_settings",
        "fileDeleteRequest" => "aregoland_space_index_delete_requests",
        "download" => "aregoland_space_index_downloads",
        other => panic!("asked for the index kind {other}"),
    }
}

/// `readLocalList(key)` of a seeded index store.
fn index_list(world: &Value, kind: &str) -> Vec<Value> {
    match world.get(index_key(kind)).and_then(Value::as_str).and_then(|t| serde_json::from_str(t).ok()) {
        Some(Value::Array(a)) => a,
        _ => Vec::new(),
    }
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

/// What card 10 answers, from the case's world.
fn answer(world: &Value, bridges: &Value, need: &Value) -> Value {
    let a: Vec<Value> = need["args"].as_array().unwrap().iter().map(parsed).collect();
    match need["fn"].as_str().unwrap() {
        "record" => {
            let kind = a[0].as_str().unwrap();
            index_list(world, kind).into_iter().find(|r| r.get("id") == Some(&a[1]) && !a[1].is_null()).map(|r| json!(r.to_string())).unwrap_or(Value::Null)
        }
        "folders" => {
            let list: Vec<Value> = index_list(world, "folder").into_iter().filter(|r| r.get("spaceId") == Some(&a[0])).collect();
            json!(Value::Array(list).to_string())
        }
        "bridges" => bridges.get(a[0].as_str().unwrap_or("")).cloned().unwrap_or(json!([])),
        f => panic!("unknown need {f}"),
    }
}

fn model(world: &Value) -> AppModel {
    let store = Arc::new(MemoryStore::default());
    if let Some(t) = world.get("aregoland_spaces").and_then(Value::as_str) {
        store.put(&keys::AREGOLAND_SPACES, t.as_bytes()).unwrap();
    }
    if let Some(t) = world.get("aregoland_space_room_rights").and_then(Value::as_str) {
        store.put(&keys::AREGOLAND_SPACE_ROOM_RIGHTS, t.as_bytes()).unwrap();
    }
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW) })
}

/// One op asked again with the answers until nothing is missing.
fn ask(m: &AppModel, op: &str, args: &Map<String, Value>, world: &Value, bridges: &Value) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..50 {
        let mut q = args.clone();
        q.insert("q".into(), json!(op));
        q.insert("clock".into(), json!(NOW.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": q }))?;
        let Some(need) = out.get("need").and_then(Value::as_array) else { return Ok(out) };
        for n in need {
            answers.insert(n["key"].as_str().unwrap().into(), answer(world, bridges, n));
        }
    }
    panic!("{op}: still asking");
}

#[test]
fn house_room_cloud_vectors() {
    let doc = doc();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 3000, "house-room-cloud.json: {} cases", cases.len());
    let mut failures = Vec::new();
    for (i, c) in cases.iter().enumerate() {
        let fun = c["fn"].as_str().unwrap();
        let wname = c["world"].as_str().unwrap();
        let world = &doc["worlds"][wname];
        let bridges = &doc["bridges"][wname];
        let m = model(world);
        let mut args: Map<String, Value> = c["args"].as_object().unwrap().clone();
        let me = c["me"].clone();
        let (op, after) = match fun {
            "evaluateRoomCloudAccess" | "evaluateRoomAccess" => {
                args.insert("me".into(), json!(me.to_string()));
                (fun, false)
            }
            "setRoomCloudFolder" => {
                args.insert("me".into(), json!(me.to_string()));
                ("roomCloudFolderPlan", true)
            }
            other => (other, false),
        };
        let got = ask(&m, op, &args, world, bridges);
        let want = c["ret"].clone();
        let ok = if after {
            match &got {
                Ok(Value::String(t)) if t == "null" => want == json!("false") && c["after"] == world["aregoland_spaces"],
                Ok(Value::String(t)) => {
                    let plan: Value = serde_json::from_str(t).unwrap();
                    let stored: Value = serde_json::from_str(c["after"].as_str().unwrap()).unwrap();
                    want == json!("true") && stored[plan["index"].as_u64().unwrap() as usize] == plan["space"]
                }
                _ => false,
            }
        } else {
            match (&got, want.as_str()) {
                (Err(CoreError::Refused(_)), Some(w)) => w == "throws TypeError",
                (Ok(Value::Null), None) => true,
                (Ok(Value::String(t)), Some(w)) => {
                    let a: Value = serde_json::from_str(t).unwrap();
                    let b: Value = serde_json::from_str(w).unwrap_or(Value::Null);
                    a == b && !w.starts_with("throws")
                }
                _ => false,
            }
        };
        if !ok {
            failures.push(format!("#{i} {fun} {} [{wname}, me {me}]: want {want}, got {got:?}", Value::Object(c["args"].as_object().unwrap().clone())));
        }
    }
    assert!(failures.is_empty(), "{} of {} cases differ:\n{}", failures.len(), cases.len(), failures.iter().take(25).cloned().collect::<Vec<_>>().join("\n"));
}
