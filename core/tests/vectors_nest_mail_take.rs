//! Card 10's Nest mail take (4459t, `core/src/cards/cloud/nest_mail_take.rs`)
//! against the web app's vectors (nest-mail-take.json; writer
//! `scripts/native-shared/vectors/nest-mail-take.ts`, written against a real
//! Nest before `nest-mail-take.ts` ran on the core). The body refusals
//! replay here exactly (the plan refuses before any request); the rounds
//! against the Nest (fresh keys, real requests) are held byte for byte
//! through the web adapter, their rules asserted in `attack_nest_mail_take.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

#[test]
fn nest_mail_take_vectors() {
    let p = format!("{}/../native/shared/generated/vectors/nest-mail-take.json", env!("CARGO_MANIFEST_DIR"));
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            if st["op"] != "bodyRefused" {
                continue;
            }
            let body = st["body"].as_str().unwrap();
            let plan = m.query(Card::Cloud, json!({ "nestMailTake": { "q": "bodyPlan", "body": body } })).unwrap();
            assert!(plan.is_null(), "{body}: {plan}");
            let ret: Value = serde_json::from_str(st["ret"].as_str().unwrap()).unwrap();
            assert_eq!(ret, json!({ "blob": null, "asked": 0 }));
            n += 1;
        }
    }
    assert_eq!(n, 7);
}
