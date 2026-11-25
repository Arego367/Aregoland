//! Attacks on the founder's grant duty (4930p, `core/src/cards/house/node_duty.rs`).
//! A grant gives a node the house's reading right: so a run starts only on
//! the device acting for the founder of a living house (foreign), a forged
//! clock neither opens the gate early nor a running duty a second time
//! (replayed), a list the server did not answer never reads as „every node is
//! gone" (forged absence), new grants stay out of a house whose founder
//! changed meanwhile, and they never go back to this device; long member
//! lists read in bounded time.

use std::sync::Arc;
use std::time::{Duration, Instant};

use aregoland_core::store::MemoryStore;
use aregoland_core::viewmodel::{AppModel, Card, Changes, Clock, Context};
use aregoland_core::world::World;
use serde_json::{json, Map, Value};

fn core() -> AppModel {
    AppModel::new(Context { store: Arc::new(MemoryStore::default()), world: World::Test, changes: Changes::new(), clock: Clock::from_fn(|| 0) })
}

fn ask(m: &AppModel, q: &str, args: Value, answer: &dyn Fn(&str) -> Value) -> Value {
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
            answers.insert(n["key"].as_str().unwrap().into(), answer(n["fn"].as_str().unwrap()));
        }
    }
}

#[test]
fn only_the_founder_of_a_living_house() {
    let m = core();
    let space = json!({ "founderId": "F" });
    assert_eq!(ask(&m, "grantDutyActs", json!({ "space": space, "spaceId": "h" }), &|f| json!(f == "acts")), json!(true));
    assert_eq!(ask(&m, "grantDutyActs", json!({ "space": space, "spaceId": "h" }), &|_| json!(false)), json!(false), "not acting for the founder");
    assert_eq!(ask(&m, "grantDutyActs", json!({ "space": space, "spaceId": "h" }), &|_| json!(true)), json!(false), "a dead house");
    assert_eq!(ask(&m, "grantDutyActs", json!({ "space": { "founderId": "" }, "spaceId": "h" }), &|f| json!(f == "acts")), json!(false), "no founder");
    assert_eq!(ask(&m, "grantDutyActs", json!({ "space": null, "spaceId": "h" }), &|_| json!(true)), json!(false));
}

#[test]
fn a_forged_clock_opens_nothing_early() {
    let m = core();
    let none = |_: &str| Value::Null;
    let due = |now: f64, last: Value, force: bool, busy: bool| ask(&m, "grantDutyDue", json!({ "busy": busy, "force": force, "now": now, "last": last }), &none);
    assert_eq!(due(1_000_000.0, json!(1_000_000.0 - 119_999.0), false, false), json!(false));
    assert_eq!(due(1_000_000.0, json!(1_000_000.0 - 120_000.0), false, false), json!(true));
    assert_eq!(due(0.0, json!(1_000_000.0), false, false), json!(false), "a clock gone back waits");
    assert_eq!(due(0.0, json!(1_000_000.0), true, true), json!(false), "forcing never starts a second run");
}

#[test]
fn no_answer_is_no_list_and_no_grant_goes_to_this_device() {
    let m = core();
    let none = |_: &str| Value::Null;
    assert_eq!(ask(&m, "grantDutyListed", json!({ "nodes": null }), &none), json!("unread"));
    assert_eq!(ask(&m, "grantDutyListed", json!({ "nodes": [] }), &none), json!("go"));
    assert_eq!(ask(&m, "grantDutyStill", json!({ "before": { "founderId": "F" }, "now": { "founderId": "X" } }), &none), json!(false));
    assert_eq!(ask(&m, "grantDutyStill", json!({ "before": { "founderId": "F" }, "now": null }), &none), json!(false));
    assert_eq!(ask(&m, "grantDutyTo", json!({ "members": [{ "deviceId": "me" }, { "deviceId": "A" }, { "deviceId": "me" }], "me": "me" }), &none), json!(["A"]));
}

#[test]
fn long_member_lists_in_bounded_time() {
    let m = core();
    let members: Vec<Value> = (0..50_000).map(|i| json!({ "deviceId": format!("D{i}") })).collect();
    let t = Instant::now();
    let out = ask(&m, "grantDutyTo", json!({ "members": members, "me": "D7" }), &|_| Value::Null);
    assert_eq!(out.as_array().unwrap().len(), 49_999);
    assert!(t.elapsed() < Duration::from_secs(10), "took {:?}", t.elapsed());
}
