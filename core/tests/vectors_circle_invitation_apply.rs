//! A circle invitation taken in on this device against the web app's vectors
//! (circle-invitation-apply.json, 4012e; writer
//! `scripts/native-shared/vectors/circle-invitation-apply.ts`, written before
//! the web ran it on the core). Each case is asked through the JSON face the
//! way the adapter (`group-invitation-apply.ts`) asks it; every read and write
//! of another module the core asks is answered from the case's `calls` — the
//! core must ask exactly those, in that order, and give the web's answer byte
//! for byte.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn doc() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/circle-invitation-apply.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn key(fun: &str, args: &[Value]) -> String {
    Value::Array(std::iter::once(json!(fun)).chain(args.iter().cloned()).collect()).to_string()
}

#[test]
fn circle_invitation_apply_vectors() {
    let doc = doc();
    let cases = doc["cases"].as_array().unwrap();
    assert!(cases.len() >= 70, "circle-invitation-apply: {} cases", cases.len());
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    for c in cases {
        let name = c["name"].as_str().unwrap();
        let fun = c["fn"].as_str().unwrap();
        let calls = c["calls"].as_array().unwrap();
        let known: Map<String, Value> = calls
            .iter()
            .map(|k| (key(k["fn"].as_str().unwrap(), k["args"].as_array().unwrap()), k["answer"].clone()))
            .collect();
        let mut answers = Map::new();
        let mut asked: Vec<String> = Vec::new();
        let got = loop {
            let mut q: Map<String, Value> = c["args"].as_object().unwrap().iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect();
            q.insert("q".into(), json!(fun));
            q.insert("clock".into(), json!("0"));
            q.insert("answers".into(), Value::Object(answers.clone()));
            match m.query(Card::House, json!({ "roles": q })) {
                Ok(Value::Object(o)) if o.contains_key("need") => {
                    for n in o["need"].as_array().unwrap() {
                        let k = n["key"].as_str().unwrap().to_string();
                        let a = known.get(&k).unwrap_or_else(|| panic!("{name}: the core asks {k}, the web never did"));
                        asked.push(k.clone());
                        answers.insert(k, a.clone());
                    }
                }
                Ok(Value::String(t)) => break Value::String(t),
                Ok(Value::Null) => break Value::Null,
                Ok(other) => panic!("{name}: answer {other}"),
                Err(CoreError::Refused("people-type-error")) => break json!("throws TypeError"),
                Err(e) => panic!("{name}: {e:?}"),
            }
        };
        let web: Vec<String> = calls.iter().map(|k| key(k["fn"].as_str().unwrap(), k["args"].as_array().unwrap())).collect();
        assert_eq!(asked, web, "{name}: the asks, in order");
        assert_eq!(got, c["ret"], "{name}");
    }
}
