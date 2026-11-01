//! The account card's child aliases part (3900ag) against the web app's
//! vectors (account-child-aliases.json; writer
//! `scripts/native-shared/vectors/account-child-aliases.ts`, written before
//! the web ran them on the core): every step through card 2's JSON face as
//! `child-device-aliases.ts` and `child-cloud-log.ts` call it — the ids the
//! web drew for cloud notices taken from what it stored, who is
//! self-determined as card 4 answered the web —, the same answers, the same
//! bytes in the alias memory and the cloud log, and the same items announced
//! to the own devices.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

use aregoland_core::doors::{keys, LocalKey};
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

struct Rig {
    m: AppModel,
    store: Arc<MemoryStore>,
}

impl Rig {
    fn ask(&self, q: Value) -> Value {
        self.m.query(Card::Account, json!({ "childAliases": q })).unwrap_or_else(|e| panic!("{q}: {e}"))
    }
    fn act(&mut self, a: Value) -> Value {
        self.m.act(Card::Account, json!({ "childAliases": a })).unwrap_or_else(|e| panic!("{a}: {e}"))
    }
    fn get(&self, k: &LocalKey) -> Value {
        self.store.get(k).unwrap().map_or(Value::Null, |b| json!(String::from_utf8(b).unwrap()))
    }
    fn set(&self, k: &LocalKey, v: &Value) {
        match v.as_str() {
            Some(t) => self.store.put(k, t.as_bytes()).unwrap(),
            None => self.store.remove(k).unwrap(),
        }
    }
    fn text(&self, q: Value) -> Value {
        serde_json::from_str(self.ask(q).as_str().unwrap()).unwrap()
    }
    /// `addChildCloudNotice` as the web calls it: the drawn id, the parsed entry.
    fn add(&mut self, notice: &Value, id: &str, sd: &Value) -> Value {
        let out = self.act(json!({ "op": "cloudAdd", "notice": notice.to_string(), "id": id, "selfDetermined": sd }));
        serde_json::from_str(out["entry"].as_str().unwrap()).unwrap()
    }
}

fn key(name: &str) -> LocalKey {
    match name {
        "aregoland_account_devices" => keys::AREGOLAND_ACCOUNT_DEVICES,
        "aregoland_linked_children" => keys::AREGOLAND_LINKED_CHILDREN,
        "aregoland_child_alias_memory" => keys::AREGOLAND_CHILD_ALIAS_MEMORY,
        "aregoland_child_cloud_log" => keys::AREGOLAND_CHILD_CLOUD_LOG,
        other => panic!("no key {other}"),
    }
}

/// The ids the web drew, from the log it stored after the step.
fn stored(step: &Value) -> Vec<Value> {
    step["log"].as_str().map_or(Vec::new(), |t| serde_json::from_str(t).unwrap())
}

#[test]
fn the_child_aliases_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/account-child-aliases.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    let store = Arc::new(MemoryStore::new());
    let now = Arc::new(AtomicI64::new(steps[0]["now"].as_i64().unwrap()));
    let n = now.clone();
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(move || n.load(Ordering::SeqCst)) };
    let mut r = Rig { m: AppModel::new(cx), store };
    // The writer's identity, laid before the first step.
    r.set(&keys::AREGOLAND_IDENTITY, &json!(r#"{"deviceId":" ME-1 ","displayName":"Mama","publicKeyJwk":{},"privateKeyJwk":{}}"#));
    let (mut announced_any, mut filtered) = (false, false);
    for (i, step) in steps.iter().enumerate() {
        let at = format!("aliases step {i} {} {}", step["op"], step["label"]);
        let before = steps.get(i.wrapping_sub(1)).map_or(step["now"].as_i64().unwrap(), |p| p["now"].as_i64().unwrap());
        now.store(before, Ordering::SeqCst);
        let sd = step.get("selfDetermined").cloned().unwrap_or(json!([]));
        let mut announced: Vec<Value> = Vec::new();
        let label = step["label"].as_str().unwrap_or("");
        let ret: Value = match step["op"].as_str().unwrap() {
            "raw" => {
                r.set(&key(step["key"].as_str().unwrap()), &step["value"]);
                Value::Null
            }
            "clock" => {
                now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
                Value::Null
            }
            "aliases" => match step["child"].as_str().filter(|c| !c.trim().is_empty()) {
                // The adapter answers a missing or empty id itself.
                None => json!([]),
                Some(c) => {
                    let mut q = json!({ "q": "aliases", "child": c });
                    if let Some(g) = step["hint"]["groupId"].as_str() {
                        q["group"] = json!(g);
                    }
                    if let Some(a) = step["hint"]["alId"].as_str() {
                        q["alId"] = json!(a);
                    }
                    r.ask(q)
                }
            },
            "memory" => r.text(json!({ "q": "memory" })),
            "remember" => {
                let rows: Value = serde_json::from_str(step["rows"].as_str().unwrap()).unwrap();
                if rows.is_array() {
                    let out = r.act(json!({ "op": "remember", "rows": step["rows"] }));
                    let learned = out.get("learned").cloned().unwrap_or(json!([]));
                    if out["stored"] == json!(true) && !learned.as_array().unwrap().is_empty() {
                        let items: Value = r.text(json!({ "q": "memoryItems", "ids": learned }));
                        announced = items.as_array().unwrap().clone();
                    }
                }
                Value::Null
            }
            "merge" => {
                let out = r.act(json!({ "op": "merge", "item": step["item"] }));
                json!(out["merged"] == json!(true) && out["stored"] == json!(true))
            }
            "log" => {
                let out = r.text(json!({ "q": "cloudLog", "selfDetermined": sd }));
                if !sd.as_array().unwrap().is_empty() && !out.as_array().unwrap().is_empty() {
                    filtered = true;
                }
                out
            }
            "add" if label.starts_with("35 ") => {
                let after = stored(step);
                for i in 0..35 {
                    let p = format!("p{i}");
                    let id = after.iter().find(|e| e["childId"] == json!("M") && e["provider"] == json!(p)).map_or("gone".to_string(), |e| e["id"].as_str().unwrap().to_string());
                    r.add(&json!({ "childId": "M", "provider": p, "label": "" }), &id, &sd);
                }
                json!(r.text(json!({ "q": "cloudLog", "selfDetermined": sd })).as_array().unwrap().len())
            }
            "add" if label.starts_with("160 ") => {
                let after = stored(step);
                for i in 0..160 {
                    let c = format!("C{i}");
                    let id = after.iter().find(|e| e["childId"] == json!(c)).map_or("gone".to_string(), |e| e["id"].as_str().unwrap().to_string());
                    r.add(&json!({ "childId": c, "provider": "x", "label": "" }), &id, &sd);
                }
                json!(r.text(json!({ "q": "cloudLog", "selfDetermined": sd })).as_array().unwrap().len())
            }
            "add" => {
                let id = step["ret"]["id"].as_str().unwrap().to_string();
                let notice: Value = serde_json::from_str(step["notice"].as_str().unwrap()).unwrap();
                r.add(&notice, &id, &sd)
            }
            "remove" => {
                let id = if label == "by id" { step["ret"].as_str().unwrap() } else { "nope" };
                r.act(json!({ "op": "cloudRemove", "id": id, "selfDetermined": sd }));
                if label == "by id" { json!(id) } else { Value::Null }
            }
            other => panic!("{at}: no op {other}"),
        };
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        assert_eq!(ret, step["ret"], "{at}");
        assert_eq!(r.get(&keys::AREGOLAND_CHILD_ALIAS_MEMORY), step["memory"], "{at}: memory");
        assert_eq!(r.get(&keys::AREGOLAND_CHILD_CLOUD_LOG), step["log"], "{at}: log");
        assert_eq!(Value::Array(announced.clone()), step["announced"], "{at}: announced");
        announced_any |= !announced.is_empty();
        now.store(step["now"].as_i64().unwrap(), Ordering::SeqCst);
    }
    assert!(announced_any && filtered);
}
