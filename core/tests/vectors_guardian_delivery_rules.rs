//! Card 2's guardian delivery queue, its pure rules (cover 4456, piece
//! 4456an), against the web app's vectors (guardian-delivery-rules.json;
//! writer `scripts/native-shared/vectors/guardian-delivery-rules.ts`, written
//! before `guardian-delivery-outbox.ts` asked the core): the pot id, reading it
//! back, the pot's stamp, which packages travel, whether the queue still tries
//! one, `via`, the stamped form, what was signed for each kind and the delivery
//! key formats — through the part `guardianOutbox`, the device's own id handed
//! in as the web read it.

use std::sync::Arc;

use aregoland_core::doors::keys;
use aregoland_core::store::{MemoryStore, Store};
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn text(v: &Value) -> Value {
    v.as_str().map_or(v.clone(), |t| serde_json::from_str(t).unwrap())
}

#[test]
fn the_pure_rules_of_the_delivery_queue_step_by_step() {
    let p = format!("{}/../native/shared/generated/vectors/guardian-delivery-rules.json", env!("CARGO_MANIFEST_DIR"));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 90, "too few steps");
    let store = Arc::new(MemoryStore::new());
    let cx = Context { store: store.clone(), world: World::Test, changes: Changes::new(), clock: Clock::fixed(0) };
    let m = AppModel::new(cx);
    let mut me = String::new();
    for (i, step) in steps.iter().enumerate() {
        let op = step["op"].as_str().unwrap();
        let at = format!("delivery rules step {i} {op} {}", step["label"]);
        assert_eq!(step["error"], Value::Null, "{at}: the web threw");
        let q = |b: Value| m.query(Card::Account, json!({ "guardianOutbox": b })).unwrap_or_else(|e| panic!("{at}: {e}"));
        let ret = match op {
            "raw" => {
                match step["value"].as_str() {
                    Some(v) => store.put(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES, v.as_bytes()).unwrap(),
                    None => store.remove(&keys::AREGOLAND_PENDING_GUARDIAN_DELIVERIES).unwrap(),
                }
                Value::Null
            }
            "me" => {
                me = step["id"].as_str().unwrap_or("").to_string();
                Value::Null
            }
            "potIdOf" => q(json!({ "q": "potId", "item": text(&step["item"]) })),
            "updatedAt" => q(json!({ "q": "updatedAt", "item": text(&step["item"]) })),
            "trying" => q(json!({ "q": "trying", "item": text(&step["item"]) })),
            "parse" => text(&q(json!({ "q": "potParse", "id": step["id"] }))),
            "travelling" => text(&q(json!({ "q": "travelling" }))),
            "via" => text(&q(json!({ "q": "via", "message": step["message"], "me": me }))),
            "stamp" => text(&q(json!({ "q": "stamp", "item": step["item"] }))),
            "signed" => q(json!({ "q": "signed", "child": step["child"], "message": step["message"] })),
            "key" => q(json!({ "q": "key", "kind": step["kind"], "id": step["id"] })),
            other => panic!("{at}: unknown op {other}"),
        };
        assert_eq!(ret, step["ret"], "{at}");
    }
}
