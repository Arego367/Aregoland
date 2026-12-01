//! What a place says whose bytes are missing, and whom it fetches them from,
//! against the web app's vectors (media-retrieval.json, 4933e; writer
//! `scripts/native-shared/vectors/media-retrieval.ts`, written from
//! `media-retrieval.ts` before it ran on the core). Every step replays
//! through card App part `retrieval` as the adapter asks it — the platform,
//! the holders, the roster and the identity first, then each transport fact
//! the core names, in the order it names them — and must give the web's state
//! and the web's transport calls, byte for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/media-retrieval.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, a: &Value) -> Value {
    m.query(Card::App, json!({ "retrieval": { "q": "state", "a": a.to_string() } })).unwrap()
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 500);
    let m = core();
    let mut kinds = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        assert_eq!(s["fn"], json!("state"), "{name}");
        let w: Value = serde_json::from_str(s["world"].as_str().unwrap()).unwrap();
        // `loadIdentity()?.deviceId`: no identity, or one without a device id, is none.
        let me = match w["me"].as_str() {
            Some("") | None => Value::Null,
            Some(id) => json!(id),
        };
        let mut a = json!({ "app": w["app"], "holders": w["holders"], "roster": w["roster"], "me": me });
        let mut calls: Vec<Value> = Vec::new();
        let got = loop {
            let r = ask(&m, &a);
            match r["need"].as_str() {
                Some("running") => {
                    calls.push(json!(["running"]));
                    a["running"] = w["running"].clone();
                }
                Some("reachable") => {
                    calls.push(json!(["reachable", w["holders"]]));
                    a["reachable"] = w["reachable"].clone();
                }
                Some("ownReachable") => {
                    calls.push(json!(["ownReachable"]));
                    a["ownReachable"] = w["ownReachable"].clone();
                }
                Some(other) => panic!("{name}: unknown need {other}"),
                None => break r["state"].clone(),
            }
            assert!(calls.len() <= 3, "{name}: asks without end");
        };
        let want: Value = serde_json::from_str(s["ret"].as_str().unwrap()).unwrap();
        assert_eq!(got, want, "{name}");
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: what the transport was asked");
        *kinds.entry(got["kind"].as_str().unwrap().to_string()).or_default() += 1;
    }
    assert_eq!(kinds.len(), 6, "{kinds:?}");
}
