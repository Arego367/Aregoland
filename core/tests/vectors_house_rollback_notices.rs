//! Card 6's stub-house rollback and access notices against the web app's
//! vectors (house-rollback-notices.json, 4012h; writer
//! `scripts/native-shared/vectors/house-rollback-notices.ts`, written before
//! the web ran them on the core). The scenarios replay through the JSON face
//! the way the adapters call it: the same stored texts and events for the
//! rollback; for the notices the same keys and values once the descriptors
//! are spelled the way the writer's translator spelled them, the room
//! module's answers (`canAccessRoom`) taken from the step's `asked`.

mod people_rig;

use std::sync::atomic::Ordering;

use aregoland_core::viewmodel::{AppModel, Card, CoreError};
use people_rig::*;
use serde_json::{json, Map, Value};

const SPACES_EVENT: &str = "aregoland:spaces-changed";

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-rollback-notices.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn call(m: &mut AppModel, op: &str, args: &Map<String, Value>, clock: i64, write: bool, asked: &[Value]) -> Result<Value, CoreError> {
    let mut answers = Map::new();
    for _ in 0..200 {
        let mut q = args.clone();
        q.insert(if write { "op" } else { "q" }.into(), json!(op));
        q.insert("clock".into(), json!(clock.to_string()));
        q.insert("answers".into(), Value::Object(answers.clone()));
        let v = if write { m.act(Card::House, json!({ "roles": q })) } else { m.query(Card::House, json!({ "roles": q })) }?;
        let Some(need) = v.get("need").filter(|_| v.is_object()).cloned() else { return Ok(v) };
        for n in need.as_array().unwrap() {
            let want = n["args"].clone();
            let hit = asked.iter().find(|a| a["args"] == want).unwrap_or_else(|| panic!("{op}: the core asks canAccessRoom{want}, the web never did"));
            answers.insert(n["key"].as_str().unwrap().into(), hit["answer"].clone());
        }
    }
    panic!("{op}: still asking");
}

/// The writer's translator: `key|{values}` — a `{t: key}` value is spelled the same way.
fn spell(v: &Value) -> Value {
    match v {
        Value::Object(o) if o.contains_key("t") => json!(format!("{}|{{}}", o["t"].as_str().unwrap())),
        other => other.clone(),
    }
}

#[test]
fn house_rollback_notices_vectors() {
    let doc = doc();
    let mut steps = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        let name = s(&sc["name"]);
        for (i, st) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let now = st["now"].as_i64().unwrap();
            r.now.store(now, Ordering::SeqCst);
            if r.common(st) {
                r.check_after("house-rollback-notices", &name, i, st);
                continue;
            }
            steps += 1;
            let op = st["op"].as_str().unwrap();
            let mut events: Vec<String> = Vec::new();
            let got = match op {
                "rollback" => {
                    let out = thrown(call(&mut r.m, "runGroupToSpaceRollbackOnce", &Map::new(), now, true, &[]));
                    let t: Value = match &out {
                        Ok(Value::String(t)) => serde_json::from_str(t).unwrap(),
                        other => panic!("{name} step {i}: answered {other:?}"),
                    };
                    if t["changed"] == json!(true) {
                        events.push(SPACES_EVENT.into());
                    }
                    Value::Null
                }
                "notices" => {
                    let mut args = Map::new();
                    for k in ["oldSpace", "newSpace", "myId"] {
                        if let Some(t) = st[k].as_str() {
                            args.insert(k.into(), json!(t));
                        }
                    }
                    let asked = st["asked"].as_array().cloned().unwrap_or_default();
                    match thrown(call(&mut r.m, "computeAccessChangeNotices", &args, now, false, &asked)) {
                        Ok(Value::String(t)) => {
                            let list: Value = serde_json::from_str(&t).unwrap();
                            let spelled: Vec<String> = list.as_array().unwrap().iter().map(|n| {
                                // The web's literal order is `{room, role}` (serde's map sorts its keys).
                                let vals = n["values"].as_object().unwrap();
                                assert!(vals.keys().all(|k| k == "room" || k == "role"), "{name} step {i}: value keys {vals:?}");
                                let parts: Vec<String> = ["room", "role"].iter().filter_map(|k| vals.get(*k).map(|v| format!("{}:{}", json!(k), spell(v)))).collect();
                                format!("{}|{{{}}}", n["key"].as_str().unwrap(), parts.join(","))
                            }).collect();
                            json!(serde_json::to_string(&spelled).unwrap())
                        }
                        other => ret_text(other),
                    }
                }
                other => panic!("house-rollback-notices: no op {other}"),
            };
            assert_eq!(got, st["ret"], "house-rollback-notices {name} step {i} ({op}): answer");
            let want: Vec<String> = st["events"].as_array().unwrap().iter().map(s).collect();
            assert_eq!(events, want, "house-rollback-notices {name} step {i} ({op}): events");
            r.check_after("house-rollback-notices", &name, i, st);
        }
    }
    assert!(steps >= 35, "house-rollback-notices: {steps} steps");
}
