//! The house's node in its MLS group, the app's side, against the web app's
//! vectors (node-mls.json, 4930e; writer `scripts/native-shared/vectors/node-mls.ts`,
//! written from `node-mls.ts` before it ran on the core on real founder, grant
//! and daemon node pieces). Each step that took a node's KeyPackage or offered
//! an own one carries its situation; the replay asks card 6's part `roles`
//! the same questions (`nodeKpWanted`, `nodeKpPick` with the node's packages
//! by position and every credential naming the node, `nodeKpOfferDue`) and
//! must come to the web's decision.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/node-mls.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn roles(m: &AppModel, q: &str, args: &[(&str, Value)], answers: &Map<String, Value>) -> Value {
    let mut o = Map::new();
    o.insert("q".into(), json!(q));
    o.insert("clock".into(), json!("0"));
    for (k, v) in args {
        o.insert((*k).into(), json!(v.to_string()));
    }
    o.insert("answers".into(), Value::Object(answers.clone()));
    m.query(Card::House, json!({ "roles": o })).unwrap()
}

/// One question to its end, every `kpNames` answered yes (the node's own packages).
fn decide(m: &AppModel, q: &str, args: &[(&str, Value)]) -> Value {
    let mut answers = Map::new();
    loop {
        let out = roles(m, q, args, &answers);
        let Some(need) = out.get("need") else { return out };
        for n in need.as_array().unwrap() {
            assert_eq!(n["fn"], "kpNames", "asked {n}");
            answers.insert(n["key"].as_str().unwrap().into(), json!(true));
        }
    }
}

#[test]
fn every_decision_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 15);
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let packages: Vec<Value> = (0..8).map(|i| json!(format!("node package {i}"))).collect();
    let (mut fetched, mut offered) = (0, 0);
    for s in steps {
        let Some(sit) = s.get("situation") else { continue };
        let name = s["name"].as_str().unwrap();
        let ret: Value = serde_json::from_str(s["ret"].as_str().unwrap()).unwrap();
        let space = sit["space"].clone();
        let readers = sit["readers"].clone();
        if sit.get("nodeId").is_some() {
            fetched += 1;
            let want = decide(&m, "nodeKpWanted", &[("space", space), ("readers", readers), ("nodeId", sit["nodeId"].clone())]);
            let got = if want != json!("true") || sit["offered"] != "node" {
                Value::Null
            } else {
                let used: Vec<Value> = sit["used"].as_array().unwrap().iter().map(|i| json!(format!("node package {}", i.as_u64().unwrap()))).collect();
                let kp = decide(&m, "nodeKpPick", &[("kps", Value::Array(packages.clone())), ("used", Value::Array(used))]);
                serde_json::from_str(kp.as_str().unwrap()).unwrap()
            };
            assert_eq!(got, ret, "{name}");
        } else {
            offered += 1;
            let due = decide(&m, "nodeKpOfferDue", &[("space", space), ("readers", readers.clone()), ("now", sit["now"].clone()), ("last", sit["last"].clone())]);
            let reached = if due == json!("true") && sit["hasGroup"] == json!(false) { readers.as_array().unwrap().len() } else { 0 };
            assert_eq!(json!(reached), ret, "{name}");
        }
    }
    assert!(fetched >= 8 && offered >= 9, "{fetched} takes, {offered} offers");
}
