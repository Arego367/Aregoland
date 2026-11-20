//! Card 10's Nest mail send (4459f, `core/src/cards/cloud/nest_mail.rs`)
//! against the web app's vectors (nest-mail-send.json; writer
//! `scripts/native-shared/vectors/nest-mail-send.ts`, written before
//! `nest-mail-send.ts` ran on the core). The signed strings, the receipt ids
//! and the peer's Nest replay here exactly; the route's runs (fresh keys,
//! random seals, stand-in rooms and line) are held byte for byte through
//! the web adapter, their rules asserted in `attack_nest_mail_send.rs`.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/nest-mail-send.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn arg(st: &Value, k: &str) -> Value {
    serde_json::from_str(st[k].as_str().unwrap()).unwrap()
}

#[test]
fn nest_mail_send_vectors() {
    let m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) });
    let ask = |q: Value| m.query(Card::Cloud, json!({ "nestMail": q })).unwrap();
    let mut n = 0;
    for sc in vectors()["scenarios"].as_array().unwrap() {
        for st in sc["steps"].as_array().unwrap() {
            let op = st["op"].as_str().unwrap();
            let got = match op {
                "mailSigned" => ask(json!({ "q": op, "nestId": arg(st, "nestId"), "from": arg(st, "from"), "id": arg(st, "id"), "sha": arg(st, "sha") })),
                "ackSigned" => ask(json!({ "q": op, "id": arg(st, "id"), "from": arg(st, "from"), "nest": arg(st, "nest"), "at": arg(st, "at") })),
                "receiptIds" => ask(json!({ "q": op, "tag": arg(st, "tag"), "payload": arg(st, "payload") })),
                "nestForPeer" => {
                    let nests = arg(st, "nests");
                    let list: Vec<(String, Value)> = nests.as_object().unwrap().iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect();
                    let rows: Vec<Value> = list.iter().map(|(a, _)| json!({ "anchor": a, "attested": [] })).collect();
                    let at = ask(json!({ "q": op, "peer": arg(st, "peer"), "nests": Value::Array(rows).to_string() }));
                    let at = at.as_f64().unwrap();
                    if at < 0.0 { Value::Null } else { Value::String(list[at as usize].1.to_string()) }
                }
                _ => continue,
            };
            let got = match (op, got) {
                ("receiptIds" | "nestForPeer", Value::Null) => Value::String("null".into()),
                ("receiptIds" | "nestForPeer", v) => v,
                (_, Value::String(t)) => Value::String(Value::String(t).to_string()),
                (_, v) => panic!("{op}: {v}"),
            };
            assert_eq!(got, st["ret"], "{} · {op}: {st}", sc["name"]);
            n += 1;
        }
    }
    assert_eq!(n, 19, "the exact steps");
}
