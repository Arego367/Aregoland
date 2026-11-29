//! What this device fetches and uploads by itself against the web app's
//! vectors (auto-policy.json, 4933b; writer
//! `scripts/native-shared/vectors/auto-policy.ts`, written from
//! `auto-fetch-limit.ts` and `auto-upload-policy.ts` before they ran on the
//! core). Every step replays through card App's part `autopolicy` as the
//! adapters ask it — the stored text the adapter hands in (none without a
//! device or when the store throws), numbers as `String(n)` — with the
//! writes and events the web made, byte for byte as the web wrote them.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const KEY: &str = "aregoland.autofetch.limit.v1.dev1";
const EVENT: &str = "aregoland-auto-fetch-limit-changed";
const UPLOAD_KEY: &str = "aregoland_auto_upload_cellular";
const UPLOAD_EVENT: &str = "aregoland-auto-upload-cellular-changed";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/auto-policy.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "autopolicy": { "q": q, "a": a.to_string() } })).unwrap()
}

/// `{"num": String(n)}` as the writer writes a number.
fn num(text: &str) -> Value {
    json!({ "num": text })
}

/// The stored text the adapter hands in, and what reading it did.
fn stored(w: &Value, key: Option<&str>, calls: &mut Vec<Value>) -> Value {
    let device = w["device"].as_bool().unwrap_or(true);
    if let Some(key) = key {
        if !device {
            return Value::Null;
        }
        calls.push(json!(["read", key]));
    }
    if w["throws"].as_bool().unwrap_or(false) {
        return Value::Null;
    }
    w.get("raw").cloned().unwrap_or(Value::Null)
}

fn load(m: &AppModel, w: &Value, calls: &mut Vec<Value>) -> String {
    let raw = stored(w, Some(KEY), calls);
    ask(m, "limitOf", json!({ "raw": raw })).as_str().unwrap().to_string()
}

fn allowed(m: &AppModel, w: &Value) -> bool {
    let raw = stored(w, None, &mut Vec::new());
    ask(m, "uploadAllowed", json!({ "raw": raw })).as_bool().unwrap()
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 200);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let w: Value = serde_json::from_str(s["world"].as_str().unwrap()).unwrap();
        let args: Value = serde_json::from_str(s["args"].as_str().unwrap()).unwrap();
        let arg = |i: usize| args[i].clone();
        let text = |i: usize| args[i]["num"].as_str().unwrap().to_string();
        let mut calls: Vec<Value> = Vec::new();
        let got: Value = match f {
            "defaultBytes" => {
                let n = ask(&m, "defaultBytes", json!({}));
                num(&n.as_u64().unwrap().to_string())
            }
            "load" => num(&load(&m, &w, &mut calls)),
            "save" => {
                if w["device"].as_bool().unwrap_or(true) {
                    let raw = ask(&m, "rawOf", json!({ "limit": text(0) }));
                    calls.push(json!(["write", KEY, raw]));
                    calls.push(json!(["event", EVENT]));
                }
                Value::Null
            }
            "may" => ask(&m, "may", json!({ "size": text(0), "limit": text(1) })),
            "mayStored" => {
                let limit = load(&m, &w, &mut calls);
                ask(&m, "may", json!({ "size": text(0), "limit": limit }))
            }
            "uploadAllowed" => json!(allowed(&m, &w)),
            "uploadRaw" => {
                let raw = ask(&m, "uploadRaw", json!({ "allowed": arg(0).as_bool().unwrap() }));
                calls.push(json!(["write", UPLOAD_KEY, raw]));
                calls.push(json!(["event", UPLOAD_EVENT]));
                Value::Null
            }
            "defer" => {
                let cellular = w["cellular"].as_bool().unwrap_or(false);
                ask(&m, "deferUpload", json!({ "cellular": cellular, "allowed": allowed(&m, &w) }))
            }
            other => panic!("{name}: unknown fn {other}"),
        };
        let want = s["ret"].as_str().map_or(Value::Null, |r| serde_json::from_str(r).unwrap());
        assert_eq!(got, want, "{name}");
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: what was written and fired");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 8, "{seen:?}");
    assert!(seen["load"] >= 45 && seen["may"] >= 120 && seen["save"] >= 19 && seen["defer"] >= 8, "{seen:?}");
}
