//! Card 0's part `delivery`, the inbox bolt (4454bh), against the web app's
//! own table and bolt (`vectors/inbox-proof.json`, writer
//! `scripts/native-shared/vectors/inbox-proof.ts`): the same types with the
//! same kinds, and the same answer for every type and every kind against every
//! line context, through the JSON face.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/inbox-proof.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })) {
        Ok(Value::String(s)) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other:?} for {q}"),
    }
}

/// What the adapter hands over of a line context.
fn line(ctx: &Value) -> Map<String, Value> {
    let mut o = Map::new();
    if let Some(Value::String(s)) = ctx.get("senderDeviceId") {
        o.insert("sender".into(), json!(s));
    }
    o.insert("serverFrame".into(), json!(ctx.get("serverFrame") == Some(&json!(true))));
    o
}

#[test]
fn the_table_and_the_bolt_are_the_webs() {
    let v = vectors();
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let table = ask(&m, json!({ "q": "ipTable" }));
    let want: Vec<Value> = v["rows"].as_array().unwrap().iter().map(|r| json!([r[0], r[1]])).collect();
    assert_eq!(table, Value::Array(want), "the same types with the same kinds, in the same order");
    let ctx = |name: &str| v["contexts"].as_array().unwrap().iter().find(|c| c[0] == name).map(|c| c[1].clone()).unwrap();
    for a in v["admits"].as_array().unwrap() {
        let mut q = line(&ctx(a["ctx"].as_str().unwrap()));
        q.insert("q".into(), json!("ipAdmit"));
        q.insert("type".into(), if a["type"].is_string() && a["type"] != "(undefined)" { a["type"].clone() } else { Value::Null });
        assert_eq!(ask(&m, Value::Object(q)), a["ret"], "{a}");
    }
    for b in v["byKind"].as_array().unwrap() {
        let mut q = line(&ctx(b["ctx"].as_str().unwrap()));
        q.insert("q".into(), json!("ipAdmit"));
        q.insert("kind".into(), b["kind"].clone());
        assert_eq!(ask(&m, Value::Object(q)), b["ret"], "{b}");
    }
}
