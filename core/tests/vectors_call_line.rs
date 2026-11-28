//! The line states and incoming tracks against the web app's vectors
//! (call-line.json, 4932t; writer `scripts/native-shared/vectors/call-line.ts`,
//! written from `call-manager.ts` before these rules ran on the core). Each
//! step is one scenario; this test drives a stand-in of `setupPcCallbacks`
//! over the writer's fake connection and tracks and asks card App's part
//! `callline` at every decision: which machine event a connection state
//! makes and whether the direct way is looked for, whether an ICE state
//! lifts the call, whether the line counts as secured, and how a track is
//! sorted. After every operation the calls made and the streams must be the
//! web's.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-line.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "callline": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn every_scenario_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 12);
    let m = core();
    for st in steps {
        let name = st["name"].as_str().unwrap();
        let init: Value = serde_json::from_str(st["pc"].as_str().unwrap()).unwrap();
        let trace: Vec<Value> = serde_json::from_str(st["trace"].as_str().unwrap()).unwrap();
        // The connection state is missing only when the writer took it away.
        let mut conn: Option<Value> = if init["conn"].is_null() && init.get("conn").is_some() { None } else { Some(init.get("conn").cloned().unwrap_or(json!("new"))) };
        let mut ice = init.get("ice").cloned().unwrap_or(json!("new"));
        let (mut main, mut call, mut screen): (Value, Vec<String>, Option<String>) = (Value::Null, Vec::new(), None);
        for t in &trace {
            let mut log: Vec<Value> = Vec::new();
            let op = t["op"].as_array().unwrap();
            let conn_arg = |c: &Option<Value>| c.clone().map_or(json!({}), |c| json!({ "conn": c }));
            match op[0].as_str().unwrap() {
                "conn" => {
                    conn = Some(op[1].clone());
                    let step = ask(&m, "conn", json!({ "conn": op[1] }));
                    if !step["event"].is_null() {
                        log.push(json!(["act", step["event"]]));
                    }
                    if step["lookDirect"] == json!(true) {
                        log.push(json!(["lookForDirect"]));
                    }
                }
                "ice" => {
                    ice = op[1].clone();
                    let mut a = conn_arg(&conn);
                    a["ice"] = ice.clone();
                    if ask(&m, "ice", a) == json!(true) {
                        log.push(json!(["act", "mediaConnected"]));
                    }
                }
                "secured" => {
                    let mut a = conn_arg(&conn);
                    a["ice"] = ice.clone();
                    log.push(json!(["secured", ask(&m, "secured", a)]));
                }
                "state" => {}
                "track" => {
                    let id = op[1].as_str().unwrap().to_string();
                    let stream = if op.len() > 3 { op[3].clone() } else { Value::Null };
                    let sorted = ask(&m, "track", json!({ "kind": op[2], "stream": stream, "main": main }));
                    main = sorted["main"].clone();
                    if sorted["screen"] == json!(true) {
                        call.retain(|x| *x != id);
                        screen = Some(id);
                        log.push(json!(["emitStreams"]));
                        log.push(json!(["emitScreen"]));
                    } else {
                        if screen.as_deref() == Some(id.as_str()) {
                            screen = None;
                            log.push(json!(["emitScreen"]));
                        }
                        call.push(id);
                        log.push(json!(["emitStreams"]));
                    }
                }
                "ended" => {
                    let id = op[1].as_str().unwrap();
                    if screen.as_deref() == Some(id) {
                        screen = None;
                        log.push(json!(["emitScreen"]));
                    }
                }
                other => panic!("{name}: op {other}"),
            }
            assert_eq!(Value::Array(log), t["calls"], "{name}: {op:?}");
            assert_eq!(main, t["main"], "{name}: {op:?} main stream");
            assert_eq!(json!(call), t["call"], "{name}: {op:?} call stream");
            assert_eq!(screen.as_ref().map_or(Value::Null, |s| json!([s])), t["screen"], "{name}: {op:?} screen");
        }
    }
}
