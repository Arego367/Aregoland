//! How full this device may get against the web app's vectors
//! (storage-limit.json, 4933h; writer
//! `scripts/native-shared/vectors/storage-limit.ts`, written from
//! `storage-limit.ts` before it ran on the core). Every step replays through
//! card App's part `storagelimit` as the adapter asks it — the stored text
//! it reads (the old key per profile while the new one is missing), numbers
//! as `String(n)`, the last times it keeps — with what the web wrote, fired
//! and showed, byte for byte, and the last times after the step.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const KEY: &str = "aregoland.storage.limit.v1";
const LEGACY: &str = "aregoland.storage.limit.v1.dev1";
const EVENT: &str = "aregoland-storage-limit-changed";
const OPEN: &str = "aregoland-open-storage";

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/storage-limit.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, a: Value) -> Value {
    m.query(Card::App, json!({ "storagelimit": { "q": q, "a": a.to_string() } })).unwrap()
}

/// `{"num": String(n)}` → the text crossing (`null` stays).
fn text(v: &Value) -> Value {
    match v {
        Value::Null => Value::Null,
        v => v["num"].clone(),
    }
}

/// The text the core gave → `{"num": text}` (`null` stays).
fn num(v: &Value) -> Value {
    match v {
        Value::Null => Value::Null,
        v => json!({ "num": v }),
    }
}

/// The adapter's `loadStorageLimit` as the crossing text (`null`: none).
fn load(m: &AppModel, w: &Value) -> Value {
    if w["throws"].as_bool().unwrap_or(false) {
        return Value::Null;
    }
    let stored = &w["stored"];
    let mut raw = stored.get(KEY).cloned().unwrap_or(Value::Null);
    if raw.is_null() && w["device"].as_bool().unwrap_or(true) {
        raw = stored.get(LEGACY).cloned().unwrap_or(Value::Null);
    }
    ask(m, "limitOf", json!({ "raw": raw }))
}

fn pressure(m: &AppModel, usage: &Value, limit: &Value, quota: &Value) -> Value {
    let p = ask(m, "pressure", json!({ "usage": text(usage), "limit": text(limit) }));
    json!({
        "limitBytes": limit, "near": p["near"], "over": p["over"], "quotaBytes": quota,
        "ratio": num(&p["ratio"]), "usageBytes": usage,
    })
}

fn n(v: &Value) -> String {
    v.as_str().map(str::to_string).unwrap_or_else(|| v["num"].as_str().unwrap().to_string())
}

#[test]
fn every_step_as_the_web_took_it() {
    let doc = vectors();
    let steps = doc["steps"].as_array().unwrap();
    assert!(steps.len() >= 900);
    let m = core();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for s in steps {
        let name = s["name"].as_str().unwrap();
        let f = s["fn"].as_str().unwrap();
        let w: Value = serde_json::from_str(s["world"].as_str().unwrap()).unwrap();
        let args: Value = serde_json::from_str(s["args"].as_str().unwrap()).unwrap();
        let state = |k: &str| w.get(k).cloned().unwrap_or(json!({ "num": "0" }));
        let (mut est, mut warned, mut noticed, mut count) =
            (state("lastEstimateAt"), state("lastWarnAt"), state("lastTightNoticeAt"), state("tightNoticeCount"));
        let now = w.get("now").cloned().unwrap_or(json!({ "num": "0" }));
        let failure_full = w["failure"].as_str() == Some("full");
        let toast_ready = !w["toastThrows"].as_bool().unwrap_or(false);
        let mut calls: Vec<Value> = Vec::new();
        let got: Value = match f {
            "load" => num(&load(&m, &w)),
            "save" => {
                let raw = ask(&m, "rawOf", json!({ "bytes": text(&args[0]) }));
                calls.push(json!(["write", KEY, raw]));
                if !w["noWindow"].as_bool().unwrap_or(false) {
                    calls.push(json!(["event", EVENT]));
                }
                json!(!w["writeFails"].as_bool().unwrap_or(false))
            }
            "pressure" => pressure(&m, &args[0], &args[1], &args[2]),
            "skipCopy" => ask(&m, "skipCopy", json!({ "incoming": text(&args[0]), "usage": text(&args[1]), "limit": text(&args[2]) })),
            "tight" => ask(&m, "tight", json!({ "full": failure_full, "usage": text(&args[0]), "quota": text(&args[1]) })),
            "measure" => {
                let entries = w["entries"].as_array().unwrap();
                let mut sum = 0.0f64;
                let list: Vec<Value> = entries
                    .iter()
                    .map(|e| {
                        let c = n(&e["chars"]);
                        sum += c.parse::<f64>().unwrap();
                        json!([e["key"], c])
                    })
                    .collect();
                let groups = ask(&m, "groups", json!({ "entries": list }));
                let groups: Vec<Value> = groups
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|g| json!({ "chars": { "num": g["chars"].to_string() }, "labelKey": g["labelKey"] }))
                    .collect();
                json!({ "chars": { "num": (sum as i64).to_string() }, "full": failure_full, "groups": groups })
            }
            "compute" => {
                let limit = num(&load(&m, &w));
                pressure(&m, &w.get("usage").cloned().unwrap_or(Value::Null), &limit, &w.get("quota").cloned().unwrap_or(Value::Null))
            }
            "fit" => {
                let b = ask(&m, "fit", json!({ "size": text(&args[0]), "limit": load(&m, &w), "quota": text(&w.get("quota").cloned().unwrap_or(Value::Null)) }));
                match b {
                    Value::Null => Value::Null,
                    b => json!({ "capacityBytes": num(&b["capacityBytes"]), "reason": b["reason"] }),
                }
            }
            "refresh" | "skipNow" => {
                if ask(&m, "refreshDue", json!({ "now": text(&now), "last": text(&est) })) == json!(true) {
                    est = now.clone();
                    calls.push(json!(["refresh"]));
                }
                if f == "refresh" {
                    Value::Null
                } else {
                    let limit = load(&m, &w);
                    let usage = text(&w.get("usage").cloned().unwrap_or(Value::Null));
                    ask(&m, "skipCopy", json!({ "incoming": text(&args[0]), "usage": usage, "limit": limit }))
                }
            }
            "warn" => {
                if ask(&m, "warnDue", json!({ "now": text(&now), "last": text(&warned) })) == json!(true) {
                    warned = now.clone();
                    if toast_ready {
                        calls.push(json!(["toast", "warning", "t:settings.storageLimit.warnToast", 8000]));
                        calls.push(json!(["event", OPEN]));
                    }
                }
                Value::Null
            }
            "notice" => {
                if ask(&m, "noticeDue", json!({ "now": text(&now), "last": text(&noticed), "count": text(&count) })) == json!(true) {
                    noticed = now.clone();
                    let c: f64 = n(&count).parse().unwrap();
                    count = json!({ "num": ((c + 1.0) as i64).to_string() });
                    if toast_ready {
                        let off = args.get(0).map_or(false, |o| o["cloudOff"].as_bool().unwrap_or(false));
                        let key = if off { "tightNoCloudToast" } else { "tightNoConsentToast" };
                        calls.push(json!(["toast", "warning", format!("t:settings.storageLimit.{key}"), 10000]));
                        calls.push(json!(["event", OPEN]));
                    }
                }
                Value::Null
            }
            "format" => ask(&m, "format", json!({ "bytes": text(&args[0]) })),
            other => panic!("{name}: unknown fn {other}"),
        };
        let want = s["ret"].as_str().map_or(Value::Null, |r| serde_json::from_str(r).unwrap());
        assert_eq!(got, want, "{name}");
        let want: Value = serde_json::from_str(s["calls"].as_str().unwrap()).unwrap();
        assert_eq!(Value::Array(calls), want, "{name}: what was written, fired and shown");
        let after = json!({ "lastEstimateAt": est, "lastTightNoticeAt": noticed, "lastWarnAt": warned, "tightNoticeCount": count });
        let want: Value = serde_json::from_str(s["state"].as_str().unwrap()).unwrap();
        assert_eq!(after, want, "{name}: the last times after");
        *seen.entry(f.to_string()).or_default() += 1;
    }
    assert_eq!(seen.len(), 13, "{seen:?}");
    assert!(seen["load"] >= 60 && seen["skipCopy"] >= 400 && seen["tight"] >= 150 && seen["fit"] >= 120 && seen["notice"] >= 70, "{seen:?}");
}
