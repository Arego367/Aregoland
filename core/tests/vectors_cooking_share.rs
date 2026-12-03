//! Card 14's sharing and small rules the web kept until 4460ci against the
//! web app's vectors (`cooking-share.json`; writer
//! `scripts/native-shared/vectors/cooking-share.ts`, written by the web app's
//! own functions before they asked the core): every step is card 14's query
//! as the adapter sends it and gives the same answer.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context, CoreError};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/cooking-share.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::new()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

#[test]
fn every_step_as_the_web_answered() {
    let v = vectors();
    let m = model();
    let mut n = 0;
    for sc in v["scenarios"].as_array().unwrap() {
        for s in sc["steps"].as_array().unwrap() {
            let part = s["part"].as_str().unwrap();
            let got = match m.query(Card::Cooking, json!({ part: s["body"] })) {
                Ok(v) => v,
                Err(CoreError::Refused(r)) if r == "cooking-type-error" => json!({ "throws": "TypeError" }),
                Err(e) => panic!("an error that is no TypeError: {e}"),
            };
            assert_eq!(got, s["ret"], "{}: {s}", sc["name"]);
            n += 1;
        }
    }
    assert!(n >= 50, "the steps were replayed ({n})");
}
