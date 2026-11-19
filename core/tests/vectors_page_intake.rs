//! A node frame at the founder's device (4457ag) against the web app's
//! vectors (page-intake.json; writer `scripts/native-shared/vectors/page-intake.ts`,
//! written before the web ran its rules on the core): which frames count,
//! whose device this is (the founder's own id, or the entry the house's
//! `findSpaceMember` finds — a member's own id first), what the opened payload
//! is, and whether a report is stored — through the house card's `intake`
//! questions and its founder-report reading — are what the web did. The web's
//! half here: the house looked up by id, the frame opened (a frame the web
//! could not open has no payload).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn rig() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) })
}

fn ask(m: &AppModel, op: &str, input: Value) -> Value {
    m.query(Card::House, json!({ "intake": { "q": op, "input": input.to_string() } })).unwrap_or_else(|e| panic!("{op}: {e}"))
}

#[test]
fn the_founder_intake_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/page-intake.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let spaces: Vec<Value> = serde_json::from_str(v["spaces"].as_str().unwrap()).unwrap();
    let m = rig();
    let mut held: std::collections::BTreeMap<String, Vec<String>> = Default::default();
    let mut checked = 0;
    for (n, step) in v["steps"].as_array().unwrap().iter().enumerate() {
        let at = format!("page-intake step {n} {}", step["label"]);
        assert!(step["error"].is_null(), "{at}");
        let frame: Value = serde_json::from_str(step["frame"].as_str().unwrap()).unwrap();
        let payload: Value = serde_json::from_str(step["payload"].as_str().unwrap()).unwrap();
        let ret: Value = serde_json::from_str(step["ret"].as_str().unwrap()).unwrap();
        let want_held: Vec<String> = serde_json::from_str(step["held"].as_str().unwrap()).unwrap();
        let space_key = step["space"].as_str().unwrap().to_string();
        let before = held.get(&space_key).cloned().unwrap_or_default();
        let got = (|| {
            let f = ask(&m, "frame", json!({ "frame": { "space_id": frame.get("space_id"), "node_id": frame.get("node_id") } }));
            if f.is_null() {
                return false;
            }
            let space_id = f["spaceId"].as_str().unwrap();
            let Some(space) = spaces.iter().find(|s| s["id"] == json!(space_id)) else { return false };
            if ask(&m, "founder", json!({ "space": space, "me": step["me"] })) != json!(true) {
                return false;
            }
            // The web's half: a frame given as it came (no `(sealed)`) did not open.
            let opened = if frame["enc"] == json!("(sealed)") { payload.clone() } else { Value::Null };
            if ask(&m, "payload", json!({ "payload": opened, "spaceId": space_id })) != json!("report") {
                return false;
            }
            let rep = m.query(Card::App, json!({ "reports": { "q": "founderReport", "space": space_id, "node": f["nodeId"], "raw": opened["report"].to_string() } })).unwrap();
            let Some(text) = rep.as_str() else { return false };
            let id = serde_json::from_str::<Value>(text).unwrap()["id"].as_str().unwrap().to_string();
            let list = held.entry(space_key.clone()).or_default();
            if list.contains(&id) {
                return false;
            }
            list.push(id);
            true
        })();
        assert_eq!(json!(got), ret, "{at}");
        let now = held.get(&space_key).cloned().unwrap_or_default();
        assert_eq!(now, want_held, "{at}: what the house holds");
        let _ = before;
        checked += 1;
    }
    assert_eq!(checked, v["steps"].as_array().unwrap().len());
}
