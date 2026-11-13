//! Card 0's part `delivery`, who a delivery goes to (4454ag), against the web
//! app's own run (`vectors/delivery-targets.json`, writer
//! `scripts/native-shared/vectors/delivery-targets.ts`, a world of real
//! persons received over the real roster way): every row that asks the
//! contact book, every anchor list, the fan-out with and without an excluded
//! device, and the index's one-person answers for every pair — asked through
//! the JSON face with what card 4 answered for each id (the `book`).

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/delivery-targets.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn ask(m: &AppModel, q: Value) -> Value {
    match m.query(Card::App, json!({ "delivery": q })).unwrap() {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("{other}"),
    }
}

/// The adapter's book for these anchors: call targets for anchor-fanout, the
/// person's devices and main flag for person-devices (empty anchors left out).
fn book(v: &Value, how: &str, anchors: &[Value]) -> Value {
    let mut b = Map::new();
    for a in anchors {
        let id = a.as_str().unwrap();
        if id.is_empty() {
            continue;
        }
        let e = &v["book"][id];
        let entry = match how {
            "anchor-fanout" => json!({ "calls": e["calls"] }),
            _ => json!({ "devices": e["devices"], "main": e["main"] }),
        };
        b.insert(id.to_string(), entry);
    }
    Value::Object(b)
}

fn how_of(m: &AppModel, kind: &str) -> String {
    ask(m, json!({ "q": "rules" }))[kind]["targets"]["how"].as_str().unwrap().to_string()
}

#[test]
fn every_target_list_as_the_web_fanned_it_out() {
    let (v, m) = (vectors(), AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) }));
    let me = v["me"].clone();
    for t in v["targets"].as_array().unwrap() {
        let kind = t["kind"].as_str().unwrap();
        let anchors = t["anchors"].as_array().unwrap();
        let b = book(&v, &how_of(&m, kind), anchors);
        let got = ask(&m, json!({ "q": "targetsFor", "kind": kind, "from": me, "anchors": anchors, "book": b }));
        assert_eq!(got, t["result"], "{kind} {:?}", t["anchors"]);
    }
    for f in v["fanOut"].as_array().unwrap() {
        let anchors: Vec<Value> = f["anchors"].as_array().unwrap().iter().filter(|a| a.as_str() != Some("")).cloned().collect();
        let b = book(&v, "person-devices", &anchors);
        assert_eq!(ask(&m, json!({ "q": "fanOut", "anchors": anchors, "exclude": f["exclude"], "book": b })), f["result"], "fanOut {f}");
    }
    for d in v["devices"].as_array().unwrap() {
        let id = d["id"].as_str().unwrap();
        let b = book(&v, "person-devices", &[d["id"].clone()]);
        let anchors: Vec<&str> = if id.is_empty() { vec![] } else { vec![id] };
        assert_eq!(ask(&m, json!({ "q": "fanOut", "anchors": anchors, "book": b })), d["devicesOf"], "devicesOf {id}");
    }
    for p in v["pairs"].as_array().unwrap() {
        let person = |k: &str| {
            let id = p[k].as_str().unwrap();
            if id.is_empty() { json!("") } else { v["book"][id]["person"].clone() }
        };
        let got = ask(&m, json!({ "q": "sameAccount", "a": p["a"], "b": p["b"], "personA": person("a"), "personB": person("b") }));
        assert_eq!(got, p["same"], "sameAccount {p}");
    }
}
