//! The travelling queue through card 0's part `delivery` (4454u) against the
//! web app's own runs (`vectors/delivery-queue.json`, written before the web
//! ran on the core): every step through the JSON face the adapter
//! `delivery-queue.ts` calls gives the same result, stored text, change note
//! and device-sync changes as the web did — and as `vectors_delivery_queue.rs`
//! holds on `transport::delivery::order` itself.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use aregoland_core::doors::{KeyFamily, LocalKey};
use aregoland_core::store::{Store, StoreError};
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

const QUEUE: &str = "aregoland_delivery_queue";

/// The web's store door in small: a refused write lands on the shelf, and
/// `get` answers the shelf first (`readLocal`); the shelf outlives a clear.
#[derive(Default)]
struct ShelfStore {
    committed: Mutex<BTreeMap<String, Vec<u8>>>,
    shelf: Mutex<BTreeMap<String, Vec<u8>>>,
    full: Mutex<bool>,
}

impl Store for ShelfStore {
    fn get(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        if let Some(v) = self.shelf.lock().unwrap().get(key.name()) {
            return Ok(Some(v.clone()));
        }
        Ok(self.committed.lock().unwrap().get(key.name()).cloned())
    }
    fn get_committed(&self, key: &LocalKey) -> Result<Option<Vec<u8>>, StoreError> {
        Ok(self.committed.lock().unwrap().get(key.name()).cloned())
    }
    fn put(&self, key: &LocalKey, value: &[u8]) -> Result<(), StoreError> {
        if *self.full.lock().unwrap() && key.name() == QUEUE {
            self.shelf.lock().unwrap().insert(key.name().to_string(), value.to_vec());
            return Err(StoreError::Backend("full".into()));
        }
        self.shelf.lock().unwrap().remove(key.name());
        self.committed.lock().unwrap().insert(key.name().to_string(), value.to_vec());
        Ok(())
    }
    fn remove(&self, key: &LocalKey) -> Result<(), StoreError> {
        self.committed.lock().unwrap().remove(key.name());
        Ok(())
    }
    fn members(&self, _family: &KeyFamily) -> Result<Vec<LocalKey>, StoreError> {
        Ok(vec![])
    }
}

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/delivery-queue.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

/// A member of the step's arguments as JSON text, its member order kept.
fn sub(a: &Json, k: &str) -> Value {
    json!(js::stringify(a.field(k).unwrap_or(&Json::Null)))
}

fn raw(a: &Json, k: &str) -> Value {
    serde_json::from_str(&js::stringify(a.field(k).unwrap_or(&Json::Null))).unwrap()
}

#[test]
fn every_step_through_the_face_as_the_web_queue_did_it() {
    let v = vectors();
    let store = Arc::new(ShelfStore::default());
    let mut m = AppModel::new(Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let key = aregoland_core::doors::keys::AREGOLAND_DELIVERY_QUEUE.clone();
    let me = "AL-ME-0001";
    let act = |m: &mut AppModel, x: Value| -> Value {
        match m.act(Card::App, json!({ "delivery": x })).unwrap() {
            Value::String(s) => serde_json::from_str(&s).unwrap(),
            other => panic!("{other}"),
        }
    };
    for sc in v["scenarios"].as_array().unwrap() {
        *store.full.lock().unwrap() = false;
        store.committed.lock().unwrap().clear();
        act(&mut m, json!({ "op": "qFlush", "me": me }));
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let a = js::parse(step["args"].as_str().unwrap()).unwrap();
            let op = a.field("op").and_then(Json::str).unwrap_or("").to_string();
            let now = raw(&a, "now");
            let at = format!("{} step {i} ({op})", sc["name"]);
            let d = match op.as_str() {
                "place" => Some(act(&mut m, json!({ "op": "qPlace", "me": me, "now": now, "target": raw(&a, "target"), "family": raw(&a, "family"),
                    "queue": raw(&a, "queue"), "slots": sub(&a, "slots"), "shelfHolds": a.field("shelfHolds").is_some_and(|x| matches!(x, Json::Bool(true))) }))),
                "queueOrders" => Some(act(&mut m, json!({ "op": "qQueueOrders", "me": me, "target": raw(&a, "target"), "family": raw(&a, "family"), "queue": raw(&a, "queue") }))),
                "targetsWithQueue" => Some(act(&mut m, json!({ "op": "qTargetsWithQueue", "me": me, "family": raw(&a, "family"), "queue": raw(&a, "queue") }))),
                "hold" => Some(act(&mut m, json!({ "op": "qHold", "me": me }))),
                "flush" => Some(act(&mut m, json!({ "op": "qFlush", "me": me }))),
                "full" => {
                    *store.full.lock().unwrap() = matches!(a.field("on"), Some(Json::Bool(true)));
                    None
                }
                "carry" => Some(act(&mut m, json!({ "op": "qCarry", "me": me, "now": now, "target": raw(&a, "target"), "ids": raw(&a, "ids"), "carry": sub(&a, "carry") }))),
                "enqueue" => Some(act(&mut m, json!({ "op": "qEnqueue", "me": me, "now": now, "family": raw(&a, "family"), "kind": raw(&a, "kind"),
                    "target": raw(&a, "target"), "receipt": raw(&a, "receipt"), "order": sub(&a, "order") }))),
                "attempt" => Some(act(&mut m, json!({ "op": "qAttempt", "me": me, "now": now, "target": raw(&a, "target"), "receipt": raw(&a, "receipt") }))),
                "foreign" => {
                    store.committed.lock().unwrap().insert(QUEUE.to_string(), a.field("text").and_then(Json::str).unwrap().as_bytes().to_vec());
                    None
                }
                other => panic!("unknown op {other}"),
            };
            let (result, changed, sync) = match &d {
                Some(d) => {
                    let result = if op == "queueOrders" {
                        Value::Array(d["ret"].as_array().unwrap().iter().map(|o| o["id"].clone()).collect())
                    } else {
                        d["ret"].clone()
                    };
                    let sync: Vec<Value> = d["sync"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|o| match o["op"].as_str().unwrap() {
                            "upsert" => json!(["upsert", o["pot"], o["value"]["id"], serde_json::to_string(&o["value"]).unwrap()]),
                            _ => json!(["remove", o["pot"], o["id"], null]),
                        })
                        .collect();
                    (result, d["changed"].as_u64().unwrap_or(0), sync)
                }
                None => (Value::Null, 0, vec![]),
            };
            assert_eq!(result, step["result"], "{at}: result");
            assert_eq!(changed, step["events"].as_u64().unwrap(), "{at}: change events");
            let want: Vec<Value> = step["sync"].as_array().unwrap().iter().map(|x| {
                let mut x = x.clone();
                if let Some(s) = x[3].as_str() {
                    x[3] = json!(serde_json::to_string(&serde_json::from_str::<Value>(s).unwrap()).unwrap());
                }
                x
            }).collect();
            assert_eq!(json!(sync), json!(want), "{at}: device sync");
            let stored = store.get_committed(&key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(json!(stored), step["stored"], "{at}: stored text");
        }
    }
}
