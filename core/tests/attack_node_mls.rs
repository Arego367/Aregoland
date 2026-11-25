//! Attacks on the house node's MLS rules, the app's side (4930e,
//! `core/src/cards/house/node_mls.rs`). A KeyPackage put into a commit gives
//! the holder of its private half a leaf in the house's group: so a package
//! is taken only for a node the house's grant names (foreign), never twice
//! (replayed), never one whose credential names someone else (forged); an own
//! KeyPackage is offered at most every 30 minutes per house, and a clock set
//! back does not open the gate again (flood); long lists read in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

/// A question to its end; `names(kp)` answers the credential reads.
fn ask(m: &AppModel, q: &str, args: Value, names: &dyn Fn(&str) -> bool) -> Value {
    let mut answers = Map::new();
    loop {
        let mut o = Map::new();
        o.insert("q".into(), json!(q));
        o.insert("clock".into(), json!("0"));
        for (k, v) in args.as_object().unwrap() {
            o.insert(k.clone(), json!(v.to_string()));
        }
        o.insert("answers".into(), Value::Object(answers.clone()));
        let out = m.query(Card::House, json!({ "roles": o })).unwrap();
        let Some(need) = out.get("need") else { return serde_json::from_str(out.as_str().unwrap()).unwrap() };
        for n in need.as_array().unwrap() {
            let kp: String = serde_json::from_str(n["args"][0].as_str().unwrap()).unwrap();
            answers.insert(n["key"].as_str().unwrap().into(), json!(names(&kp)));
        }
    }
}

#[test]
fn only_a_node_the_grant_names() {
    let m = core();
    let none = |_: &str| true;
    assert_eq!(ask(&m, "nodeKpWanted", json!({ "space": { "id": "h" }, "readers": ["node-a"], "nodeId": "node-b" }), &none), json!(false));
    assert_eq!(ask(&m, "nodeKpWanted", json!({ "space": null, "readers": ["node-a"], "nodeId": "node-a" }), &none), json!(false), "no house, no package");
    assert_eq!(ask(&m, "nodeKpWanted", json!({ "space": { "id": "h" }, "readers": "node-a", "nodeId": "node-a" }), &none), json!(false), "a text is no reader list");
}

#[test]
fn never_twice_never_a_forged_credential() {
    let m = core();
    let only_b = |kp: &str| kp == "kp-b";
    assert_eq!(ask(&m, "nodeKpPick", json!({ "kps": ["kp-a", "kp-b"], "used": [] }), &only_b), json!("kp-b"), "a credential naming another is skipped");
    assert_eq!(ask(&m, "nodeKpPick", json!({ "kps": ["kp-a", "kp-b"], "used": ["kp-b"] }), &only_b), Value::Null, "the used one is never taken again");
    let any = |_: &str| true;
    assert_eq!(ask(&m, "nodeKpPick", json!({ "kps": [], "used": [] }), &any), Value::Null);
}

#[test]
fn offers_are_paced_and_a_clock_set_back_waits() {
    let m = core();
    let any = |_: &str| true;
    let due = |now: f64, last: Value| ask(&m, "nodeKpOfferDue", json!({ "space": { "encryptionProtocol": "mls" }, "readers": ["node-a"], "now": now, "last": last }), &any);
    assert_eq!(due(1000.0, Value::Null), json!(true), "a first offer");
    assert_eq!(due(1_000.0 + 1_799_999.0, json!(1000.0)), json!(false));
    assert_eq!(due(1_000.0 + 1_800_000.0, json!(1000.0)), json!(true));
    assert_eq!(due(0.0, json!(1_000_000.0)), json!(false), "a clock set back does not offer again");
    assert_eq!(ask(&m, "nodeKpOfferDue", json!({ "space": { "encryptionProtocol": "sender-keys" }, "readers": ["node-a"], "now": 5, "last": null }), &any), json!(false));
    assert_eq!(ask(&m, "nodeKpOfferDue", json!({ "space": { "encryptionProtocol": "mls" }, "readers": [], "now": 5, "last": null }), &any), json!(false));
}

#[test]
fn long_lists_in_bounded_time() {
    let m = core();
    let kps: Vec<String> = (0..20_000).map(|i| format!("kp-{i}")).collect();
    let t = Instant::now();
    let none = |_: &str| false;
    assert_eq!(ask(&m, "nodeKpPick", json!({ "kps": kps.clone(), "used": kps }), &none), Value::Null);
    assert!(t.elapsed() < Duration::from_secs(10), "took {:?}", t.elapsed());
}
