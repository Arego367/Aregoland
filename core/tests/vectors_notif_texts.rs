//! Card 0's part `delivery`, the notification texts pushed to the background
//! receivers (4454bd), against the web app's own merge
//! (`vectors/notif-texts.json`, writer `scripts/native-shared/vectors/notif-texts.ts`):
//! every pushed set laid over the German defaults through the JSON face must
//! give the web's table.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/notif-texts.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?}"),
    }
}

#[test]
fn every_push_merged_as_the_web_merged() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let steps = v["steps"].as_array().unwrap();
    assert!(steps.len() > 10);
    for s in steps {
        let pushed = match s["pushed"].as_str().unwrap() {
            "(undefined)" => Value::Null,
            t => json!(t),
        };
        let got = ask(&m, json!({ "q": "ntTexts", "defaults": v["defaults"], "pushed": pushed }));
        assert_eq!(got, s["merged"], "{}", s["name"]);
    }
    assert_eq!(ask(&m, json!({ "q": "ntTextMax" })), json!(300));
}
