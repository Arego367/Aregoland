//! Card 10's Nest byte queue (5200c, `core/src/cards/cloud/nest_transport.rs`)
//! against the web app's vectors (nest-byte-queue.json; writer
//! `scripts/native-shared/vectors/nest-byte-queue.ts`, written before
//! `nest-byte-transport.ts` ran on the core). The holder candidates and
//! targets, what an offer leaves here (pushed away, reduced, kept whole,
//! stored again) and the incoming transfers cleared replay here exactly; the
//! queue's rounds (uploads, sends, proofs against a stand-in Nest, the queue
//! after) are held byte for byte through the web adapter, their rules
//! asserted in `attack_nest_byte_queue.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const URLS: [(&str, &str); 3] = [("n1", "http://192.168.1.21:7443"), ("n2", "http://192.168.1.22:7443"), ("n3", "http://192.168.1.23:7443")];

fn named(v: Value) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.into_iter().map(|u| match URLS.iter().find(|(_, x)| u == *x) { Some((n, _)) => json!(n), None => u }).collect()),
        v => v,
    }
}

#[test]
fn nest_byte_queue_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-byte-queue.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| match m.query(Card::Cloud, json!({ "nestTransport": q })).unwrap() {
        Value::String(t) => serde_json::from_str(&t).unwrap_or(Value::String(t)),
        v => v,
    };
    let arg = |st: &Value, k: &str| -> Value { st.get(k).map(|v| serde_json::from_str(v.as_str().unwrap()).unwrap()).unwrap_or(Value::Null) };
    let limits = ask(json!({ "q": "limits" }));
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let want: Value = serde_json::from_str(st["ret"].as_str().unwrap_or("null")).unwrap();
            match st["op"].as_str().unwrap() {
                "targets" => {
                    let (eps, targets) = (st["endpoints"].clone(), st["targets"].clone());
                    assert_eq!(ask(json!({ "q": "candidates", "known": want["known"].to_string(), "eps": eps })), want["candidates"], "{st}");
                    assert_eq!(named(ask(json!({ "q": "nestTargets", "targets": targets, "eps": eps }))), want["nest"], "{st}");
                    assert_eq!(named(ask(json!({ "q": "queueTargets", "targets": targets, "eps": eps, "own": "\"me\"" }))), want["queue"], "{st}");
                }
                "offer" => {
                    let mode = arg(st, "mode");
                    if mode == "only-this" {
                        continue; // nothing goes out: the plan's, before any rule here
                    }
                    let r = &want["result"];
                    let auto = arg(st, "auto") == json!(true);
                    let defer = arg(st, "cellular") == json!(true) && arg(st, "cellularAllowed") != json!(true);
                    assert_eq!(ask(json!({ "q": "waitsForWifi", "auto": auto, "defer": defer })), r["deferred"], "{st}");
                    let confirmed = r["confirmed"].as_f64().unwrap();
                    let base = json!({ "q": "offerEnd", "drop": mode == "not-this", "hold": mode != "not-this", "confirmed": confirmed, "consent": confirmed > 0.0 && arg(st, "consent") == json!(true) });
                    let mut end = ask(base.clone());
                    if end["do"] == "askHad" {
                        let mut q = base;
                        q["had"] = json!(arg(st, "had") == json!(true));
                        end = ask(q);
                    }
                    assert_eq!(end["droppedLocal"], r["droppedLocal"], "{st}");
                    assert_eq!(end["heldLocal"], r["heldLocal"], "{st}");
                    // The file lies here exactly when the offer says it is held.
                    let here = want["local"].as_object().unwrap().contains_key(r["hash"].as_str().unwrap());
                    assert_eq!(here, r["heldLocal"].as_bool().unwrap() || end["do"] == "store", "{st}");
                }
                "evict" => {
                    let rows = arg(st, "rows");
                    let rows = rows.as_array().unwrap();
                    let now = 1_000_000_000.0;
                    let touched: Vec<f64> = rows.iter().map(|r| now - r[1].as_f64().unwrap()).collect();
                    let gone = ask(json!({ "q": "evict", "now": now, "touched": json!(touched).to_string() }));
                    let gone: Vec<usize> = gone.as_array().unwrap().iter().map(|i| i.as_u64().unwrap() as usize).collect();
                    let left: Vec<Value> = rows.iter().enumerate().filter(|(i, _)| !gone.contains(i)).map(|(_, r)| r[0].clone()).collect();
                    assert_eq!(Value::Array(left), want, "{st}");
                    assert!(gone.len() <= rows.len());
                }
                _ => continue,
            }
            n += 1;
        }
    }
    assert_eq!(limits["maxIncoming"], json!(16));
    assert_eq!(n, 6 + 24 + 7 + 6);
}
