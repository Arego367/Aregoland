//! The house's FSK, slice g, against the web app's vectors (house-fsk.json,
//! 4016g; writer `scripts/native-shared/vectors/house-fsk.ts`, written before
//! the web ran them on the core). Every case runs the way the adapter does —
//! asked until nothing is missing — and must answer the web's answer byte for
//! byte (a throw as a throw). The signer, the certificate and the signatures
//! are answered from what the web read and signed; card 2's chain is the
//! core's own; the account's other devices and the device a house knows me
//! as stand beside the cases.

use std::sync::Arc;

use aregoland_core::doors::LocalKey;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

const NOW: f64 = 1_792_584_000_000.0;

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/house-fsk.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn parsed(v: &Value) -> Value {
    v.as_str().map(|t| serde_json::from_str(t).unwrap()).unwrap_or(Value::Null)
}

fn model(store: Arc<MemoryStore>) -> AppModel {
    AppModel::new(Context { store, world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| NOW as i64) })
}

fn answer(doc: &Value, c: &Value, account: &AppModel, n: &Value) -> Value {
    let a: Vec<Value> = n["args"].as_array().unwrap().clone();
    match n["fn"].as_str().unwrap() {
        "chain" => {
            let mut q: Map<String, Value> = ["sender", "identity", "account", "cert", "payload", "sig"].iter().zip(&a).filter(|(_, v)| v.is_string()).map(|(k, v)| ((*k).to_string(), v.clone())).collect();
            q.insert("q".into(), json!("chain"));
            q.insert("stored".into(), json!(true));
            account.query(Card::Account, json!({ "cert": q })).unwrap()
        }
        "retired" => json!(false),
        "signer" => c["device"]["signer"].clone(),
        "sibling" => c["device"]["sibling"].clone(),
        "cert" => c["device"]["cert"].clone(),
        "sign" => {
            let canonical = parsed(&a[0]);
            c["signed"].as_array().unwrap().iter().find(|s| s[0] == canonical).unwrap_or_else(|| panic!("{}: the web never signed {canonical}", c["name"]))[1].clone()
        }
        "accountDevices" => doc["roster"].clone(),
        "hausDevice" => doc["haus"].get(parsed(&a[0]).as_str().unwrap()).cloned().unwrap_or(Value::Null),
        f => panic!("{}: asked {f}", c["name"]),
    }
}

#[test]
fn the_core_answers_every_case_as_the_web_did() {
    let doc = vectors();
    let account = model(Arc::new(MemoryStore::default()));
    let mut failures = Vec::new();
    let cases = doc["cases"].as_array().unwrap();
    for c in cases {
        let store = Arc::new(MemoryStore::default());
        if let Some(t) = c.get("spaces").and_then(Value::as_str) {
            store.put(&LocalKey::known("aregoland_spaces").unwrap(), t.as_bytes()).unwrap();
        }
        let m = model(store);
        let op = c["fn"].as_str().unwrap();
        let mut base = c["args"].as_object().unwrap().clone();
        base.retain(|_, v| !v.is_null());
        let mut answers = Map::new();
        let mut got = None;
        for _ in 0..50 {
            let mut q = base.clone();
            q.insert("clock".into(), json!(NOW.to_string()));
            q.insert("answers".into(), Value::Object(answers.clone()));
            q.insert("q".into(), json!(op));
            match m.query(Card::House, json!({ "roles": q })) {
                Err(_) => {
                    got = Some(json!("{\"throws\":\"TypeError\"}"));
                    break;
                }
                Ok(out) => {
                    let Some(need) = out.get("need").and_then(Value::as_array) else {
                        got = Some(out);
                        break;
                    };
                    for n in need.clone() {
                        answers.insert(n["key"].as_str().unwrap().into(), answer(&doc, c, &account, &n));
                    }
                }
            }
        }
        let got = got.unwrap_or_else(|| panic!("{}: still asking", c["name"]));
        // The purge's choice comes as positions in the stored list; the web wrote their ids.
        let got = if op == "spacesAboveOwnFsk" {
            let spaces: Vec<Value> = c.get("spaces").and_then(Value::as_str).map(|t| serde_json::from_str(t).unwrap()).unwrap_or_default();
            let at: Vec<Value> = serde_json::from_str(got.as_str().unwrap()).unwrap();
            json!(Value::Array(at.iter().map(|i| spaces[i.as_u64().unwrap() as usize].get("id").cloned().unwrap_or(Value::Null)).collect()).to_string())
        } else {
            got
        };
        if got != c["ret"] {
            failures.push(format!("{}: want {} got {}", c["name"], c["ret"], got));
        }
    }
    assert!(failures.is_empty(), "{} of {} cases:\n{}", failures.len(), cases.len(), failures.join("\n"));
}
