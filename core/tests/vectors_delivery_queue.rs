//! The travelling queue beyond `delivery-store.json` against the web app's
//! own runs (`vectors/delivery-queue.json`, 4454q; writer
//! `scripts/native-shared/vectors/delivery-queue.ts`): a queue's whole list
//! laid into the pot, the carried packet, the held writes and their flush —
//! every step replayed on `transport::delivery::order` must leave the same
//! stored text, give the same result, announce the same device-sync changes
//! and note a change exactly where the web fired its event.

use std::sync::Mutex;
use std::collections::BTreeMap;

use aregoland_core::doors::{DeliveryKind, KeyFamily, LocalKey};
use aregoland_core::store::{Store, StoreError};
use aregoland_core::transport::delivery::json::{js, Json};
use aregoland_core::transport::delivery::order::{OrderQueue, QueueSlot};
use aregoland_core::transport::delivery::SyncOut;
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

fn strs(v: &Json, k: &str) -> Vec<String> {
    match v.field(k) {
        Some(Json::Arr(a)) => a.iter().filter_map(|x| x.str().map(str::to_string)).collect(),
        _ => vec![],
    }
}

fn st<'a>(v: &'a Json, k: &str) -> &'a str {
    v.field(k).and_then(Json::str).unwrap_or("")
}

fn slots(v: &Json) -> Vec<QueueSlot> {
    let Some(Json::Arr(a)) = v.field("slots") else { return vec![] };
    a.iter()
        .map(|s| QueueSlot {
            receipt: st(s, "receipt").to_string(),
            fresh: matches!(s.field("fresh"), Some(Json::Bool(true))),
            kind: s.field("kind").and_then(Json::str).and_then(DeliveryKind::from_wire),
            order: s.field("order").cloned().unwrap_or(Json::Null),
            tries_until: s.field("triesUntil").and_then(Json::num),
            attempts: s.field("attempts").and_then(Json::num).unwrap_or(0.0),
        })
        .collect()
}

fn ids(list: &[Vec<(String, Option<Json>)>]) -> Value {
    Value::Array(list.iter().map(|o| json!(aregoland_core::transport::delivery::json::get_str(o, "id").unwrap_or(""))).collect())
}

#[test]
fn every_step_as_the_web_queue_did_it() {
    let v = vectors();
    let store = ShelfStore::default();
    let key = aregoland_core::doors::keys::AREGOLAND_DELIVERY_QUEUE.clone();
    // One page for the whole run, as the writer's: the queue's memory (queue
    // times, waiting packets, held writes) and the store's shelf carry over.
    let mut q = OrderQueue::new("AL-ME-0001");
    for sc in v["scenarios"].as_array().unwrap() {
        *store.full.lock().unwrap() = false;
        store.committed.lock().unwrap().clear();
        q.flush_attempts(&store);
        q.take_changed();
        q.take_sync();
        for (i, step) in sc["steps"].as_array().unwrap().iter().enumerate() {
            let a = js::parse(step["args"].as_str().unwrap()).unwrap();
            let now = a.field("now").and_then(Json::num).unwrap() as i64;
            let op = st(&a, "op");
            let at = format!("{} step {i} ({op})", sc["name"]);
            let result = match op {
                "place" => json!(q.place_queue_orders(&store, st(&a, "target"), st(&a, "family"), st(&a, "queue"), &slots(&a),
                    matches!(a.field("shelfHolds"), Some(Json::Bool(true))), now)),
                "queueOrders" => ids(&q.load_queue_orders(&store, st(&a, "target"), st(&a, "family"), st(&a, "queue"))),
                "targetsWithQueue" => json!(q.targets_with_queue(&store, st(&a, "family"), st(&a, "queue"))),
                "hold" => {
                    q.hold_writes();
                    Value::Null
                }
                "flush" => {
                    q.flush_attempts(&store);
                    Value::Null
                }
                "full" => {
                    *store.full.lock().unwrap() = matches!(a.field("on"), Some(Json::Bool(true)));
                    Value::Null
                }
                "carry" => json!(q.attach_carry(&store, st(&a, "target"), &strs(&a, "ids"), a.field("carry").cloned().unwrap_or(Json::Null), now)),
                "enqueue" => {
                    let kind = a.field("kind").and_then(Json::str).and_then(DeliveryKind::from_wire);
                    json!(q.enqueue(&store, st(&a, "family"), kind, st(&a, "target"), st(&a, "receipt"), a.field("order").cloned().unwrap_or(Json::Null), 0, now))
                }
                "attempt" => json!(q.note_attempt(&store, st(&a, "target"), st(&a, "receipt"), now)),
                "foreign" => {
                    store.committed.lock().unwrap().insert(QUEUE.to_string(), st(&a, "text").as_bytes().to_vec());
                    Value::Null
                }
                other => panic!("unknown op {other}"),
            };
            assert_eq!(result, step["result"], "{at}: result");
            let changed = q.take_changed();
            assert_eq!(changed, step["events"].as_u64().unwrap() > 0, "{at}: change event");
            let sync: Vec<Value> = q
                .take_sync()
                .into_iter()
                .map(|o| match o {
                    SyncOut::Upsert { pot, value } => json!(["upsert", pot, value.field("id").and_then(Json::str).unwrap_or(""), js::stringify(&value)]),
                    SyncOut::Remove { pot, id } => json!(["remove", pot, id, null]),
                })
                .collect();
            assert_eq!(json!(sync), step["sync"], "{at}: device sync");
            let stored = store.get_committed(&key).unwrap().map(|b| String::from_utf8(b).unwrap());
            assert_eq!(json!(stored), step["stored"], "{at}: stored text");
        }
    }
}
