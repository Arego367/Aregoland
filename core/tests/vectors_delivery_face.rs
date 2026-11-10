//! Card 0's part `delivery` (4454d) against the web app's own runs
//! (`vectors/delivery-store.json`): the sending-state fold, the spacing table
//! and the door's send records, replayed through the JSON face the web
//! adapters (`sending-state.ts`, `resend-spacing.ts`) call — the same answers
//! `vectors_delivery_store.rs` holds on `transport::delivery` itself.

use std::sync::Arc;

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Value};

fn vectors() -> Value {
    let p = format!("{}/../native/shared/generated/vectors/delivery-store.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn model() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn text(v: Value) -> Value {
    match v {
        Value::String(s) => serde_json::from_str(&s).unwrap(),
        other => panic!("not a text: {other}"),
    }
}

fn entries(v: &Value) -> Value {
    match v.as_object() {
        Some(m) => Value::Array(m.iter().map(|(k, v)| json!([k, v])).collect()),
        None => json!([]),
    }
}

/// The writer's `samePerson`: the first seven characters agree and both are peers.
fn same(a: &str, b: &str) -> bool {
    a.chars().take(7).eq(b.chars().take(7)) && a.starts_with("AL-P")
}

#[test]
fn every_fold_as_the_web_folded_it() {
    let (v, m) = (vectors(), model());
    for (i, c) in v["folds"].as_array().unwrap().iter().enumerate() {
        let inp = &c["input"];
        let mut devices: Vec<String> = Vec::new();
        let mut add = |d: &str| {
            if !d.is_empty() && !devices.iter().any(|x| x == d) {
                devices.push(d.to_string());
            }
        };
        for r in inp["recipients"].as_array().unwrap() {
            add(r.as_str().unwrap());
        }
        for o in inp["orders"].as_array().unwrap() {
            add(o["target"].as_str().unwrap());
        }
        for k in ["parked", "reached", "ended"] {
            if let Some(m) = inp[k].as_object() {
                for d in m.keys() {
                    add(d);
                }
            }
        }
        let pairs: Vec<Value> = devices
            .iter()
            .flat_map(|a| devices.iter().filter(move |b| *b != a && same(a, b)).map(move |b| json!([a, b])))
            .collect();
        let mut q = json!({ "q": "fold", "recipients": inp["recipients"], "parked": entries(&inp["parked"]), "reached": entries(&inp["reached"]),
            "ended": entries(&inp["ended"]), "orders": inp["orders"], "same": pairs, "now": inp["now"] });
        if let Some(d) = inp.get("done") {
            q["done"] = d.clone();
        }
        let got = text(m.query(Card::App, json!({ "delivery": q })).unwrap());
        assert_eq!(got["state"], c["result"]["state"], "fold {i}: state");
        assert_eq!(got["nextChangeAt"].as_f64(), c["result"]["nextChangeAt"].as_f64(), "fold {i}: next change");
    }
}

#[test]
fn the_spacing_table_as_the_web_has_it() {
    let (v, m) = (vectors(), model());
    for c in v["spacingMs"].as_array().unwrap() {
        let got = text(m.query(Card::App, json!({ "delivery": { "q": "spacingMs", "unacked": c["unacked"] } })).unwrap());
        assert_eq!(got.as_f64(), c["ms"].as_f64(), "{c}");
    }
}

#[test]
fn the_send_records_as_the_web_kept_them() {
    let v = vectors();
    let mut m = model();
    let sc = v["scenarios"].as_array().unwrap().iter().find(|s| s["name"] == "spacing").unwrap();
    for st in sc["steps"].as_array().unwrap() {
        let a: Value = serde_json::from_str(st["args"].as_str().unwrap()).unwrap();
        let (now, op) = (a["now"].clone(), a["op"].as_str().unwrap());
        match op {
            "note" => {
                m.act(Card::App, json!({ "delivery": { "op": "noteSend", "kind": a["kind"], "room": a["room"], "receipt": a["receipt"],
                    "startedAt": a["startedAt"], "unacked": a["unacked"], "now": now } }))
                    .unwrap();
            }
            "notDue" => {
                let got = text(m.act(Card::App, json!({ "delivery": { "op": "notDue", "kind": a["kind"], "room": a["room"], "receipt": a["receipt"],
                    "unacked": a["unacked"], "now": now } })).unwrap());
                assert_eq!(got, st["result"], "{a}");
            }
            "forgetFresh" => {
                m.act(Card::App, json!({ "delivery": { "op": "forgetFresh", "room": a["room"], "now": now } })).unwrap();
            }
            other => panic!("unknown op {other}"),
        }
    }
}

/// A send record changes no screen: card 0 announces no change for it.
#[test]
fn a_send_record_announces_no_change() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let changes = Changes::new();
    let heard = Arc::new(AtomicUsize::new(0));
    let h = heard.clone();
    changes.subscribe(move |_| {
        h.fetch_add(1, Ordering::SeqCst);
    });
    let mut m = AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes, clock: Clock::from_fn(|| 0) });
    for a in [
        json!({ "op": "noteSend", "kind": "message", "room": "r", "receipt": "m", "startedAt": 0, "unacked": 0, "now": 0 }),
        json!({ "op": "notDue", "kind": "message", "room": "r", "receipt": "m", "unacked": 0, "now": 1 }),
        json!({ "op": "forgetFresh", "room": "r", "now": 2 }),
    ] {
        m.act(Card::App, json!({ "delivery": a })).unwrap();
    }
    assert_eq!(heard.load(Ordering::SeqCst), 0);
}
