//! The account card's founder rules, against the web app's vectors
//! (account-founder.json, 3995b; writer
//! `scripts/native-shared/vectors/account-founder.ts`, written before the web
//! ran them on the core): every step goes through card 2's JSON face as the
//! adapters (`founder-acting.ts`, `founder-signing.ts`,
//! `founder-record-currency.ts`, `founder-transfer-approval.ts`) call it
//! (part `founder`, with the lineage part beside it), and the answer — or the
//! throw — must be the web's. Where an adapter keeps a step on the web (the
//! house identity, the account key read, the default inputs), the test does
//! what the adapter does around the core's question.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/account-founder.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

fn rig() -> Rig {
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 1_792_584_000_000) };
    Rig { m: AppModel::new(cx), store }
}

impl Rig {
    fn ask(&self, q: Value) -> Result<Value, String> {
        self.m.query(Card::Account, json!({ "founder": q })).map_err(|e| e.to_string())
    }
    fn get(&self, k: &aregoland_core::doors::LocalKey) -> Option<Value> {
        self.store.get(k).unwrap().and_then(|b| serde_json::from_slice(&b).ok())
    }
}

/// `{ q: name, member: <the web's own text>… }` with the members the step carried.
fn payload(name: &str, step: &Value, members: &[(&str, &str)]) -> Value {
    let mut m = Map::new();
    m.insert("q".into(), json!(name));
    for (from, to) in members {
        if let Some(t) = step.get(format!("{from}Text")) {
            m.insert((*to).into(), t.clone());
        }
    }
    Value::Object(m)
}

fn text_of(v: &Value) -> Value {
    json!(v.to_string())
}

/// What `founderSiblingPersona` does around the core's question.
fn persona(r: &Rig, step: &Value) -> Result<Value, String> {
    let me = r.get(&keys::AREGOLAND_IDENTITY).and_then(|i| i.get("deviceId").cloned());
    let founder = &step["founderId"];
    let Some(me) = me.filter(|m| m.as_str().is_some_and(|s| !s.is_empty())) else { return Ok(json!("null")) };
    if founder.as_str().is_none_or(str::is_empty) || *founder == me {
        return Ok(json!("null"));
    }
    let Some(account) = r.m.query(Card::Account, json!({ "accountKey": { "q": "publicJwk" } })).map_err(|e| e.to_string())?.as_str().map(String::from) else {
        return Ok(json!("null"));
    };
    // No proof handed in: the web reads the house store (empty in the vectors).
    let mut q = json!({ "q": "persona", "me": text_of(&me), "account": account });
    if let Some(p) = step.get("proofText") {
        q["proof"] = p.clone();
    }
    r.ask(q)
}

#[test]
fn account_founder_vectors() {
    let doc = vectors();
    let mut checked = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        let mut r = rig();
        for step in sc["steps"].as_array().unwrap() {
            let op = step["op"].as_str().unwrap();
            let what = format!("{} {op} {}", sc["name"], step.to_string().chars().take(240).collect::<String>());
            let parsed = |k: &str| step.get(format!("{k}Text")).map(|t| serde_json::from_str::<Value>(t.as_str().unwrap()).unwrap());
            let res: Result<Value, String> = match op {
                "raw" => {
                    let key = match step["key"].as_str().unwrap() {
                        "aregoland_identity" => keys::AREGOLAND_IDENTITY,
                        "aregoland_account_key" => keys::AREGOLAND_ACCOUNT_KEY,
                        other => panic!("{other}"),
                    };
                    r.store.put(&key, step["value"].as_str().unwrap().as_bytes()).unwrap();
                    Ok(Value::Null)
                }
                "absorb" => r.m.act(Card::Account, json!({ "lineage": { "op": "absorb", "raw": step["rawText"], "origin": step["origin"] } })).map_err(|e| e.to_string()),
                // The adapter parses the core's text.
                "deviceIds" => r.ask(payload("deviceIds", step, &[("space", "space")])).map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap()),
                "isSender" => r.ask(payload("isSender", step, &[("space", "space"), ("sender", "sender")])),
                "isDevice" => {
                    // `identity?.deviceId`: a null identity has no id.
                    let mut q = payload("isDevice", step, &[("space", "space"), ("siblings", "siblings")]);
                    if let Some(me) = parsed("me").filter(|m| !m.is_null()) {
                        q["me"] = text_of(&me);
                    }
                    r.ask(q)
                }
                "acts" => {
                    let me = parsed("me").unwrap();
                    let mut q = payload("isDevice", step, &[("space", "space"), ("siblings", "siblings")]);
                    q["me"] = text_of(&me);
                    match r.ask(q) {
                        Ok(Value::Bool(false)) => Ok(json!(false)),
                        Ok(_) => {
                            r.ask(json!({ "q": "acting", "order": step["orderText"], "me": text_of(&me), "present": step["presentText"] })).map(|acting| {
                                let acting: Value = serde_json::from_str(acting.as_str().unwrap()).unwrap();
                                json!(if acting.is_null() { step.get("isMain") != Some(&json!(false)) } else { acting == me })
                            })
                        }
                        Err(e) => Err(e),
                    }
                }
                "acting" => r.ask(payload("acting", step, &[("order", "order"), ("me", "me"), ("present", "present")])).map(|t| serde_json::from_str(t.as_str().unwrap()).unwrap()),
                "persona" => persona(&r, step),
                "retiredRecord" => r.ask(payload("retiredRecord", step, &[("record", "record")])).or(Ok(json!(false))),
                "retiredRecords" => {
                    let list = match parsed("records") {
                        None | Some(Value::Null) => json!([]),
                        Some(Value::String(s)) => json!(s.chars().map(|c| c.to_string()).collect::<Vec<_>>()),
                        Some(v) => v,
                    };
                    match r.ask(json!({ "q": "retiredRecords", "records": text_of(&list) })) {
                        Ok(at) => {
                            let picked: Vec<Value> = at.as_array().unwrap().iter().map(|i| list[i.as_u64().unwrap() as usize].clone()).collect();
                            // Compared as values: serde holds members sorted.
                            let want: Value = serde_json::from_str(step["ret"].as_str().unwrap()).unwrap();
                            assert_eq!(json!(picked), want, "{what}: records");
                            Ok(step["ret"].clone())
                        }
                        Err(_) => Ok(json!("[]")),
                    }
                }
                "shippedKeys" => r.ask(json!({ "q": "approvalKeys" })),
                "canonical" => r.ask(payload("canonical", step, &[("a", "a")])),
                "approval" => {
                    let a = parsed("approval");
                    if !matches!(a, Some(Value::Object(_) | Value::Array(_))) {
                        Ok(json!(false))
                    } else {
                        r.ask(payload("approval", step, &[("approval", "approval"), ("urkunde", "urkunde"), ("keys", "keys")]))
                    }
                }
                other => panic!("no op {other}"),
            };
            let threw = step["error"].as_str() == Some("threw");
            match res {
                Ok(v) => {
                    assert!(!threw, "{what}: the web threw, the core answered {v}");
                    if op != "absorb" && op != "raw" {
                        assert_eq!(v, step["ret"], "{what}: answer");
                    }
                }
                Err(e) => assert!(threw, "{what}: the core refused: {e}"),
            }
            checked += 1;
        }
    }
    assert!(checked > 600, "{checked} steps");
}
