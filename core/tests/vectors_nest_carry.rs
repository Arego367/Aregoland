//! Card 10's Nest carry (4459e, `core/src/cards/cloud/nest_carry.rs`) against
//! the web app's vectors (nest-carry.json; writer
//! `scripts/native-shared/vectors/nest-carry.ts`, written before the two
//! files ran on the core). The signed strings, the packet ids and the cap
//! replay here exactly; the carried frames and the built carries depend on
//! fresh keys and random seals and are held byte for byte through the web
//! adapters (the writer's output before and after the move); their rules
//! are asserted step by step in `attack_nest_carry.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/nest-carry.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn arg(st: &Value, k: &str) -> Value {
    serde_json::from_str(st[k].as_str().unwrap()).unwrap()
}

#[test]
fn nest_carry_vectors() {
    let doc = vectors();
    let m = model();
    let mut n = 0;
    for sc in doc["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let op = st["op"].as_str().unwrap();
            let mut q = Map::new();
            q.insert("q".into(), json!(op));
            match op {
                "carrySigned" | "ackSigned" => {
                    for k in ["to", "from", "id", "sha", "at"] {
                        if st.get(k).is_some() {
                            q.insert(k.into(), arg(st, k));
                        }
                    }
                }
                "doorSigned" => {
                    q.insert("door".into(), Value::String(arg(st, "door").to_string()));
                }
                "carryId" => {
                    q.insert("roomId".into(), arg(st, "roomId"));
                    q.insert("inner".into(), arg(st, "inner"));
                }
                "inlineMax" => {}
                _ => continue,
            }
            let got = m.query(Card::Cloud, json!({ "nestCarry": Value::Object(q) })).unwrap();
            let got = match (op, got) {
                ("inlineMax", Value::String(t)) => Value::String(t),
                (_, Value::String(t)) => Value::String(Value::String(t).to_string()),
                (_, v) => panic!("{op}: {v}"),
            };
            assert_eq!(got, st["ret"], "{} · {op}: {st}", sc["name"]);
            n += 1;
        }
    }
    assert_eq!(n, 8, "the exact steps");
}
