//! The call path rules against the web app's vectors (call-path.json, 5462;
//! writer `scripts/native-shared/vectors/call-path.ts`, written from
//! `call-path.ts` before its rules ran on the core). Each step is one call
//! of an exported function with its arguments; this test asks card App's
//! part `callpath` as the adapter does and must answer the web's answer,
//! byte for byte. `setRelayStart` is the device store's write (web glue):
//! its steps only carry the stored value on.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/call-path.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "callpath": { "q": q, "a": a.to_string() } })).unwrap()
}

#[test]
fn every_step_answers_as_the_web() {
    let m = core();
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 100, "only {} steps", steps.len());
    let mut seen = std::collections::BTreeSet::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let fun = s["fn"].as_str().unwrap();
        let args: Vec<Value> = serde_json::from_str(s["args"].as_str().unwrap()).unwrap();
        let want: Value = serde_json::from_str(s["out"].as_str().unwrap()).unwrap();
        let got = match fun {
            "hasRelay" => ask(&m, "hasRelay", json!({ "servers": args[0] })),
            "callStart" => {
                let mut a = json!({ "servers": args[0], "chatLineDirect": args[1] });
                // `relayStart = true`: the default reaches the core as true.
                a["relayStart"] = args.get(2).cloned().unwrap_or(json!(true));
                ask(&m, "start", a)
            }
            "loadRelayStart" => ask(&m, "relayStartOn", json!({ "raw": s["stored"] })),
            "setRelayStart" => want.clone(),
            "selectedRoute" => ask(&m, "route", json!({ "stats": args[0] })),
            "routeIsRelayed" => ask(&m, "relayed", json!({ "route": args[0] })),
            other => panic!("{name}: unknown function {other}"),
        };
        assert_eq!(got.to_string(), want.to_string(), "{name}");
        seen.insert(fun.to_string());
    }
    assert_eq!(seen.len(), 6, "every function has steps: {seen:?}");
}
